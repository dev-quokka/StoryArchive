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

// Constrain generated evidence to the messages in this request.
function roomOutputSchema(messages) {
  const messageIndex = { type: "integer", enum: messages.map((_, i) => i) };
  const entries = array(object({ ...entry.properties, messageIndex }));
  const position = (statuses, locationName) => object({
    characterName: string, status: { type: "string", enum: statuses }, locationName, messageIndex
  });
  return object({ newCharacters: entries, newLocations: entries, locationUpdates: array({ anyOf: [
    position(["UPDATED"], string), position(["UNKNOWN", "UNCHANGED"], { type: "null" })
  ] }) });
}

// Paths use only schema-defined keys and array offsets, never response keys or values.
function schemaIssue(value, rule, path = "$") {
  const type = value === null ? "null" : Array.isArray(value) ? "array" : typeof value;
  const validType = rule.type === "integer" ? Number.isInteger(value) : [rule.type].flat().includes(type);
  if (!validType) return { type: "field_type", path };
  if (rule.enum && !rule.enum.includes(value)) return { type: "field_enum", path };
  if (type === "array") {
    for (const [index, item] of value.entries()) {
      const issue = schemaIssue(item, rule.items, `${path}[${index}]`);
      if (issue) return issue;
    }
  } else if (type === "object") {
    for (const key of rule.required) {
      const child = path + "." + key;
      if (!Object.hasOwn(value, key)) return { type: "missing_field", path: child };
      const issue = schemaIssue(value[key], rule.properties[key], child);
      if (issue) return issue;
    }
    if (Object.keys(value).length !== rule.required.length) return { type: "extra_field", path };
  }
  return null;
}

module.exports = { schema, roomSchema, roomOutputSchema, schemaIssue };
