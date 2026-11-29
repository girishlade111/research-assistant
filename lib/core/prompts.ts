export function extractPromptVariables(templateText: string): string[] {
  const found = new Set<string>();
  const regex = /\{\{\s*([a-zA-Z0-9_.-]{1,64})\s*\}\}/g;
  let match: RegExpExecArray | null;
  while ((match = regex.exec(templateText)) !== null) {
    found.add(match[1]);
  }
  return Array.from(found);
}

export function substitutePromptVariables(
  templateText: string,
  values: Record<string, string>
): string {
  return templateText.replace(
    /\{\{\s*([a-zA-Z0-9_.-]{1,64})\s*\}\}/g,
    (full, key: string) => (key in values ? values[key] : full)
  );
}
