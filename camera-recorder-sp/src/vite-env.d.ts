/// <reference types="vite/client" />
declare const __BUILD__: string
declare const __VERSION__: string
declare module 'gifenc' {
  export function GIFEncoder(): { writeFrame(index: Uint8Array, width: number, height: number, opts?: { palette?: number[][]; delay?: number }): void; finish(): void; bytes(): Uint8Array }
  export function quantize(rgba: Uint8Array | Uint8ClampedArray, maxColors: number): number[][]
  export function applyPalette(rgba: Uint8Array | Uint8ClampedArray, palette: number[][]): Uint8Array
}
declare const __SCHEMA_MANIFEST__: { files: string[]; config: string }
declare const __CONNECTIONS__: { api: string; names: string[] }[]
