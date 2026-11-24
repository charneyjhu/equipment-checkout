// Cleans HTML from the rich-text editor before it's stored, so item info can
// only contain basic formatting and safe links (no scripts, styles, or embeds).
const sanitizeHtml = require('sanitize-html');

const OPTIONS = {
  allowedTags: ['p', 'div', 'br', 'strong', 'b', 'em', 'i', 'u', 'del', 's', 'a', 'h1', 'h2', 'h3',
    'ul', 'ol', 'li', 'blockquote', 'pre', 'code'],
  allowedAttributes: { a: ['href'] },
  allowedSchemes: ['http', 'https', 'mailto'],
  transformTags: {
    a: sanitizeHtml.simpleTransform('a', { target: '_blank', rel: 'noopener noreferrer' }),
  },
};

function clean(html) {
  const out = sanitizeHtml(String(html || ''), { ...OPTIONS, allowedAttributes: { a: ['href', 'target', 'rel'] } }).trim();
  // Treat an editor that only contains empty blocks as empty.
  return out.replace(/<(div|p)>(\s|<br\s*\/?>)*<\/\1>/g, '').trim() ? out : null;
}

// Only http(s) links are accepted for manuals.
function cleanUrl(url) {
  const s = String(url || '').trim();
  if (!s) return null;
  try {
    const u = new URL(s);
    return u.protocol === 'http:' || u.protocol === 'https:' ? u.href : undefined;
  } catch {
    return undefined; // invalid
  }
}

module.exports = { clean, cleanUrl };
