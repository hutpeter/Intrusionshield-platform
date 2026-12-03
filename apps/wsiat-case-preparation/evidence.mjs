export function prepareCase({ sources, observations }) {
  const sourceById = new Map(sources.map((source, index) => [
    source.id, { ...source, page: index + 2 },
  ]));
  const fields = new Map();
  for (const { field, value, sourceId } of observations) {
    const source = sourceById.get(sourceId);
    if (!source) throw new Error(`Unknown evidence source: ${sourceId}`);
    if (!fields.has(field)) fields.set(field, new Map());
    const values = fields.get(field);
    if (!values.has(value)) values.set(value, new Map());
    values.get(value).set(sourceId, source);
  }
  return {
    fields: [...fields].map(([label, values]) => ({
      label,
      conflict: values.size > 1,
      candidates: [...values].map(([value, citations]) => ({
        value, sources: [...citations.values()],
      })),
    })),
    timeline: [...sourceById.values()].sort((a, b) => a.recordedOn.localeCompare(b.recordedOn)),
  };
}
