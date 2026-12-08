const { createHash, randomBytes } = require("node:crypto");
const { isAbsolute } = require("node:path");

const hashCode = (code) => createHash("sha256").update(code).digest("hex");

function positiveInteger(value, fallback, name) {
  const number = value === undefined ? fallback : Number(value);
  if (!Number.isSafeInteger(number) || number < 1) throw new Error(name + " 설정을 확인해 주세요.");
  return number;
}

function deploymentConfig(env) {
  if (!["mock", "openai"].includes(env.STORY_AI_MODE)) {
    throw new Error("배포 환경에 STORY_AI_MODE=mock 또는 openai를 설정해 주세요.");
  }
  const key = env.OPENAI_API_KEY?.trim();
  const model = env.OPENAI_MODEL?.trim();
  if (env.STORY_AI_MODE === "openai" && (!key || !model)) {
    throw new Error("실제 AI 모드에 OPENAI_API_KEY와 OPENAI_MODEL이 필요합니다.");
  }
  if (!env.STORY_USAGE_DB || !isAbsolute(env.STORY_USAGE_DB)) {
    throw new Error("STORY_USAGE_DB에 영구 디스크의 절대 파일 경로를 설정해 주세요.");
  }
  let codes;
  try {
    const entries = Object.entries(JSON.parse(env.STORY_ACCESS_CODES ?? ""));
    if (!entries.length || entries.some(([hash, expires]) =>
      !/^[a-f0-9]{64}$/.test(hash) || typeof expires !== "string" ||
      !expires.endsWith("Z") || !Number.isFinite(Date.parse(expires)))) throw new Error();
    codes = new Map(entries.map(([hash, expires]) => [hash, Date.parse(expires)]));
  } catch {
    throw new Error("STORY_ACCESS_CODES에 코드 해시와 UTC 만료 시각을 설정해 주세요.");
  }
  return {
    settings: { mode: env.STORY_AI_MODE, key, model }, codes, path: env.STORY_USAGE_DB,
    perCode: positiveInteger(env.STORY_PER_CODE_LIMIT, 10, "STORY_PER_CODE_LIMIT"),
    total: positiveInteger(env.STORY_TOTAL_LIMIT, 50, "STORY_TOTAL_LIMIT"),
    concurrent: positiveInteger(env.STORY_CONCURRENT_LIMIT, 1, "STORY_CONCURRENT_LIMIT"),
    port: positiveInteger(env.PORT, 10000, "PORT")
  };
}

function openUsage(path) {
  const { DatabaseSync } = require("node:sqlite");
  const db = new DatabaseSync(path);
  try {
    db.exec("PRAGMA busy_timeout = 1000; PRAGMA synchronous = FULL");
    db.exec("CREATE TABLE IF NOT EXISTS usage (code_hash TEXT PRIMARY KEY, calls INTEGER NOT NULL)");
    const getCount = db.prepare("SELECT calls FROM usage WHERE code_hash = ?");
    const getTotal = db.prepare("SELECT COALESCE(SUM(calls), 0) AS calls FROM usage");
    const increment = db.prepare("INSERT INTO usage VALUES (?, 1) ON CONFLICT(code_hash) DO UPDATE SET calls = calls + 1");
    return {
      reserve(hash, { perCode, total }) {
        db.exec("BEGIN IMMEDIATE");
        try {
          const allowed = (getCount.get(hash)?.calls ?? 0) < perCode && getTotal.get().calls < total;
          if (allowed) increment.run(hash);
          db.exec("COMMIT");
          return allowed;
        } catch (error) {
          db.exec("ROLLBACK");
          throw error;
        }
      },
      close: () => db.close()
    };
  } catch (error) {
    db.close();
    throw error;
  }
}

function createDeployment(config, usage = openUsage(config.path), now = Date.now) {
  let inFlight = 0;
  return {
    settings: config.settings,
    authenticate(header) {
      const code = /^Bearer ([A-Za-z0-9_-]{32})$/.exec(header ?? "")?.[1];
      if (!code) return;
      const hash = hashCode(code);
      if (config.codes.get(hash) > now()) return hash;
    },
    reserve(hash) {
      if (config.codes.get(hash) <= now() || !config.codes.has(hash)) return 401;
      if (inFlight >= config.concurrent) return 429;
      try {
        if (!usage.reserve(hash, config)) return 429;
      } catch {
        return 503;
      }
      inFlight += 1;
      return () => { inFlight -= 1; };
    },
    close: () => usage.close()
  };
}

if (require.main === module) {
  const days = Number(process.argv[2] ?? 7);
  if (!Number.isInteger(days) || days < 1 || days > 365) {
    console.error("사용법: node analysis/deployment.js [유효 기간(1~365일)]");
    process.exitCode = 1;
  } else {
    const code = randomBytes(24).toString("base64url");
    console.log(JSON.stringify({
      accessCode: code,
      serverEntry: { [hashCode(code)]: new Date(Date.now() + days * 86400000).toISOString() }
    }, null, 2));
  }
}

module.exports = { deploymentConfig, createDeployment, hashCode };
