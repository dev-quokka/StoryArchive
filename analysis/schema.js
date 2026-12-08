function object(properties) {
  return { type: "object", properties, required: Object.keys(properties), additionalProperties: false };
}

const string = { type: "string" };
const entry = object({ name: string, description: string });
const array = (items) => ({ type: "array", items });

const schema = object({
  newCharacters: array(entry),
  newLocations: array(entry),
  locationUpdates: array(object({ characterName: string, locationName: string }))
});

const roomSchema = object({
  ...schema.properties,
  newCharacters: array(object({ name: string, description: string, messageIndex: { type: "integer" } })),
  newLocations: array(object({ name: string, description: string, messageIndex: { type: "integer" } })),
  locationUpdates: array(object({
    characterName: string,
    status: { type: "string", enum: ["UPDATED", "UNCHANGED", "UNKNOWN"] },
    locationName: { type: ["string", "null"] },
    messageIndex: { type: "integer" }
  }))
});

// This validator covers the exact schema vocabulary above.
function matchesSchema(value, rule) {
  if (Array.isArray(rule.type)) return rule.type.some((type) => matchesSchema(value, { ...rule, type }));
  if (rule.type === "null") return value === null;
  if (rule.type === "integer") return Number.isInteger(value);
  if (rule.type === "string") return typeof value === "string" && (!rule.enum || rule.enum.includes(value));
  if (rule.type === "array") return Array.isArray(value) && value.every((item) => matchesSchema(item, rule.items));
  return value !== null && typeof value === "object" && !Array.isArray(value) &&
    Object.keys(value).length === rule.required.length &&
    rule.required.every((key) => Object.hasOwn(value, key) && matchesSchema(value[key], rule.properties[key]));
}

module.exports = { schema, roomSchema, matchesSchema };
