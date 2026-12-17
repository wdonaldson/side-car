/** A GitHub owner or repository name: letters, digits, `.`, `_`, `-`, and never `.` or `..` (they would climb out of the API path). */
export const isName = (s: string): boolean => /^[A-Za-z0-9._-]+$/.test(s) && !/^\.+$/.test(s);

/** `owner/name`, each part a name. */
export const isRepo = (s: string): boolean => {
  const parts = s.split('/');
  return parts.length === 2 && parts.every(isName);
};
