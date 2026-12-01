/** Extracts up to 2 uppercase initials from a user display name. */
export function getInitials(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return 'U';
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return `${parts[0][0]}${parts[parts.length - 1][0]}`.toUpperCase();
}

/** Sanitizes an uploaded source filename for object storage keys. */
export function sanitizeFileName(name: string): string {
  const clean = name.replace(/[^a-zA-Z0-9._-]+/g, '_').replace(/^_+/, '');
  return clean.slice(0, 80) || 'materi';
}
