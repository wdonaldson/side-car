/** A project or repository name: what Azure DevOps allows has no slash, and `.` or `..` would climb out of the API path. */
export const isName = (s: string): boolean => s !== '' && s.trim() === s && !/[\\/!]/.test(s) && !/^\.+$/.test(s);
