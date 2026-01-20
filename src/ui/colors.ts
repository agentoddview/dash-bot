export type ServerColor = {
  name: string;
  hex: number;
};

const palette: ServerColor[] = [
  { name: "Red", hex: 0xe74c3c },
  { name: "Blue", hex: 0x3498db },
  { name: "Green", hex: 0x2ecc71 },
  { name: "Purple", hex: 0x9b59b6 },
  { name: "Orange", hex: 0xe67e22 },
  { name: "Yellow", hex: 0xf1c40f },
  { name: "Teal", hex: 0x1abc9c },
  { name: "Pink", hex: 0xe91e63 }
];

export function getServerColor(key: string) {
  const index = hashString(key) % palette.length;
  return palette[index];
}

function hashString(value: string) {
  let hash = 0;
  for (let i = 0; i < value.length; i += 1) {
    hash = (hash * 31 + value.charCodeAt(i)) >>> 0;
  }
  return hash;
}

export { palette as serverColorPalette };
