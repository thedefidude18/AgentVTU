export default function SelfIdBadge({ verified = false, size = "default", className = "" }) {
  const status = verified ? "verified" : "required";
  const label = verified ? "Self Agent ID verified" : "Self Agent ID verification required";
  return (
    <span
      className={`self-id-badge self-id-badge-${size} ${status} ${className}`.trim()}
      role="img"
      aria-label={label}
      title={label}
    >
      <img src="/assets/brands/self-id.avif" alt="" />
    </span>
  );
}
