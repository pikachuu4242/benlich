export function getAllowedEmails(): string[] {
  const raw = process.env.ALLOWED_EMAILS ?? "";
  return raw
    .replace(/\r/g, "")
    .split(/[,;\n]/)
    .map((email) =>
      email
        .trim()
        .replace(/^['"]+|['"]+$/g, "")
        .trim()
        .toLowerCase()
    )
    .filter((email) => email.length > 0);
}

export function isEmailAllowed(email: string | null | undefined): boolean {
  if (!email) return false;
  const allowed = getAllowedEmails();
  if (allowed.length === 0) return false;
  return allowed.includes(email.trim().toLowerCase());
}
