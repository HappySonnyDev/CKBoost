const paths = {
  trash: "M9 2h6v2H9zM7 4h2v2H7zM15 4h2v2h-2zM2 6h20v2H2zM4 8h2v12H4zM18 8h2v12h-2zM6 20h12v2H6z",
  wallet: "M4 3h14v2h-14ZM2 5h2v2h-2ZM18 5h2v2h-2ZM2 7h20v2h-20ZM2 9h2v10h-2ZM20 9h2v2h-2ZM14 11h8v2h-8ZM14 13h2v2h-2ZM20 13h2v2h-2ZM14 15h8v2h-8ZM20 17h2v2h-2ZM4 19h16v2h-16Z",
  bell: "M9 2h6v2h-6ZM7 4h2v2h-2ZM15 4h2v2h-2ZM5 6h2v7h-2ZM17 6h2v7h-2ZM3 13h2v2h-2ZM19 13h2v2h-2ZM3 15h18v2h-18ZM8 18h2v2h-2ZM14 18h2v2h-2ZM8 20h8v2h-8Z",
  trophy: "M6 3h12v2h-12ZM2 5h6v2h-6ZM16 5h6v2h-6ZM2 7h2v4h-2ZM6 7h2v4h-2ZM16 7h2v4h-2ZM20 7h2v4h-2ZM4 11h4v2h-4ZM16 11h4v2h-4ZM6 13h2v2h-2ZM16 13h2v2h-2ZM8 15h8v2h-8ZM11 17h2v2h-2ZM9 19h6v2h-6Z",
  udt: "M4 4h12v2h-12ZM2 6h2v8h-2ZM16 6h2v2h-2ZM8 8h12v2h-12ZM6 10h2v4h-2ZM20 10h2v8h-2ZM12 12h4v4h-4ZM4 14h4v2h-4ZM6 16h2v2h-2ZM8 18h12v2h-12Z",
  ckb: "M11.6 9.2H8v1.2h1.2v1.2h1.2v1.2h1.2V14H14V2h-2.4ZM4.4 6.8H8V5.6H6.8V4.4H5.6V3.2H4.4V2H2V14h2.4Z",
};

export function FigmaIcon({ name, size = 24 }: {
  name: keyof typeof paths;
  size?: number;
}) {
  return (
    <svg aria-hidden="true" data-glyph={name} width={size} height={size}
      viewBox={name === "ckb" ? "0 0 16 16" : "0 0 24 24"}
      shapeRendering="crispEdges" fill="currentColor"
      style={{ width: size, height: size, flexShrink: 0, display: "inline-block", verticalAlign: "middle" }}>
      <path d={paths[name]} />
    </svg>
  );
}
