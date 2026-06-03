export default function WhaleFinLogo({ className = "h-8 w-8" }) {
  return (
    <span
      className={`relative grid shrink-0 place-items-center rounded-full shadow-[0_0_26px_rgba(232,65,66,0.28)] ring-1 ring-white/15 transition duration-300 hover:shadow-[0_0_38px_rgba(232,65,66,0.42)] ${className}`}
      aria-hidden="true"
    >
      <img
        src="/whale-logo.jpeg"
        alt=""
        className="h-full w-full rounded-full object-cover"
        draggable="false"
      />
      <span className="pointer-events-none absolute inset-0 rounded-full ring-1 ring-avax-red/45" />
      <span className="pointer-events-none absolute inset-[2px] rounded-full bg-gradient-to-br from-white/20 via-transparent to-black/18" />
    </span>
  );
}
