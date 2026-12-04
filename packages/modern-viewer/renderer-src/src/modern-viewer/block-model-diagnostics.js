const intentionallyUnmeshed = new Set(['air', 'cave_air', 'void_air', 'water', 'flowing_water', 'lava', 'flowing_lava', 'bubble_column']);

export function blockModelDiagnostics(modelInfo) {
  let count = 0;
  const examples = [];
  for (const row of modelInfo?.values() ?? []) {
    const issues = row.issues.filter(issue => {
      const name = /^No valid models after transformation for block (?:minecraft:)?([a-z_]+)$/u.exec(issue)?.[1];
      return !intentionallyUnmeshed.has(name);
    });
    if (!issues.length) continue;
    count++;
    if (examples.length < 8) examples.push({ state: String(row.cacheKey).slice(0, 100),
      message: issues[0].slice(0, 160) });
  }
  return { count, examples };
}
