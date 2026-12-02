// Each account's fixed "photo slot": same initials and hue on every screen.
const HUES = ["#2b59c3", "#b45309", "#7a3fb0", "#1f7a6a", "#9d174d", "#3f6212"];

function initials(name: string) {
  const parts = name.trim().split(/[\s._-]+/).filter(Boolean);
  if (parts.length === 0) return "?";
  return (parts.length > 1 ? parts[0][0] + parts[parts.length - 1][0] : parts[0].slice(0, 2)).toUpperCase();
}

function hueFor(id: string) {
  let h = 0;
  for (const ch of id) h = (h * 31 + ch.charCodeAt(0)) >>> 0;
  return HUES[h % HUES.length];
}

export function Monogram({ id, name, size = 40 }: { id: string; name: string; size?: number }) {
  return (
    <span
      aria-hidden
      className="grid shrink-0 place-items-center rounded-lg font-extrabold text-white"
      style={{ background: id ? hueFor(id) : "var(--line)", width: size, height: size, fontSize: size * 0.38 }}
    >
      {initials(name)}
    </span>
  );
}
