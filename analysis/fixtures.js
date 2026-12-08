const result = (newCharacters = [], newLocations = [], locationUpdates = []) => ({
  newCharacters, newLocations, locationUpdates
});
const character = (name, description) => ({ name, description });
const location = (name, description) => ({ name, description });
const position = (characterName, locationName) => ({ characterName, locationName });

const knownCharacters = ["서윤", "도현", "미루"];
const knownLocations = ["달빛 등대", "솔바람 나루"];

const examples = [
  ["new-character", "신규 인물", "연우는 마을에서 낡은 시계를 고치는 수리공이다.",
    result([character("연우", "낡은 시계를 고치는 수리공")])],
  ["known-character", "기존 인물 재등장", "서윤은 새 지도를 펼쳤다.", result()],
  ["new-place", "신규 장소 방문", "미루는 붉은 벽돌로 지은 새벽 자료관에 도착했다.",
    result([], [location("새벽 자료관", "붉은 벽돌로 지은 자료관")], [position("미루", "새벽 자료관")])],
  ["known-place", "기존 장소 재방문", "도현은 달빛 등대로 돌아왔다.",
    result([], [], [position("도현", "달빛 등대")])],
  ["both", "신규 인물과 장소", "항해 일지를 복원하는 보존사 나래가 바닥에 조개껍데기가 박힌 별모래 부두에 도착했다.",
    result([character("나래", "항해 일지를 복원하는 보존사")],
      [location("별모래 부두", "바닥에 조개껍데기가 박힌 부두")], [position("나래", "별모래 부두")])],
  ["movement", "장소 이동", "서윤은 달빛 등대에 있었다. 오후에 솔바람 나루에 도착했다.",
    result([], [], [position("서윤", "솔바람 나루")])],
  ["mention", "장소 언급", "도현은 샘물이 흐르는 흰돌 정원을 이야기하며 내일 가 보겠다고 말했다.",
    result([], [location("흰돌 정원", "샘물이 흐르는 정원")])],
  ["small-talk", "일반 대화", "잘 잤어? 응, 오늘은 기분이 좋아.", result()],
  ["conflict", "기존 설명과 충돌", "미루는 왕실 요리사다. 달빛 등대는 금으로 지었다고 한다.", result()],
  ["unclear", "위치 불명확", "서윤은 달빛 등대나 솔바람 나루에 있을지도 모른다. 아무도 보지 못했다.", result()]
];

const fixtures = new Map(examples.map(([id, label, text, expected]) => [id, {
  label, input: { messages: [text], knownCharacters, knownLocations }, expected
}]));

module.exports = { fixtures };
