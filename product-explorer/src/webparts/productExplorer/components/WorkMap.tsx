import * as React from 'react';
import styles from './ProductExplorer.module.scss';
import type { IProduct } from '../model';
import { lineOf } from './parts';

type Point = [number, number];
const WIDTH: number = 640;
const HEIGHT: number = 400;
const LEFT: number = 24;
const RIGHT: number = 616;
const TOP: number = 50;
const BOTTOM: number = 362;
const MAX_LINES: number = 8;

/** A line starts on its own row and turns once to end on a neighbouring row, so lines cross like on a transit map. */
function route(index: number, count: number): Point[] {
  const row = (r: number): number => count > 1 ? TOP + r * (BOTTOM - TOP) / (count - 1) : HEIGHT / 2;
  const block: number = index - index % 3;
  const end: number = block + (index % 3 + 1) % Math.min(3, count - block);
  const turn: number = block % 2 ? 330 : 200;
  return [[LEFT, row(index)], [turn, row(index)], [turn + Math.min(Math.abs(row(end) - row(index)), 150), row(end)], [RIGHT, row(end)]];
}

/** The point at a share (0 to 1) of the way along a route. */
function pointAt(points: Point[], share: number): Point {
  const lengths: number[] = points.slice(1).map((p, i) => Math.sqrt(Math.pow(p[0] - points[i][0], 2) + Math.pow(p[1] - points[i][1], 2)));
  let left: number = share * lengths.reduce((a, b) => a + b, 0);
  let i: number = 0;
  while (i < lengths.length - 1 && left > lengths[i]) left -= lengths[i++];
  const part: number = left / lengths[i];
  return [points[i][0] + (points[i + 1][0] - points[i][0]) * part, points[i][1] + (points[i + 1][1] - points[i][1]) * part];
}

export interface IWorkMapProps {
  products: IProduct[];
  categories: string[];
  /** Products to light up. Undefined when nothing is filtered. */
  lit?: number[];
  onOpen: (productId: number) => void;
}

/**
 * The map in the header: one line per category, one station per product. It reacts to search and filters.
 * It is decoration for the eye; everything it offers is also in the lists below, so assistive technology skips it.
 */
export const WorkMap: React.FC<IWorkMapProps> = ({ products, categories, lit, onOpen }) => {
  const shown: string[] = categories.slice(0, MAX_LINES);
  const lines = shown.map((category, index) => {
    const points: Point[] = route(index, shown.length);
    const stops: IProduct[] = products.filter(p => p.category === category);
    return {
      category,
      path: `M${points.map(p => p.join(' ')).join('L')}`,
      label: points[0],
      stations: stops.map((product, i) => ({ product, at: pointAt(points, stops.length > 1 ? 0.16 + 0.8 * i / (stops.length - 1) : 0.5), on: !lit || lit.indexOf(product.id) !== -1 }))
    };
  });
  const named: boolean = !!lit && lit.length <= 5;

  return (
    <svg className={styles.map} viewBox={`0 0 ${WIDTH} ${HEIGHT}`} aria-hidden="true">
      {lines.map((line, index) => (
        <g key={line.category} style={lineOf(index)} className={line.stations.some(s => s.on) ? '' : styles.off}>
          <path className={styles.rail} d={line.path} pathLength={1} style={{ animationDelay: `${index * 110}ms` }} />
          <path className={styles.train} d={line.path} pathLength={1} style={{ animationDelay: `${index * -2.3}s` }} />
          <text className={styles.mapLine} x={line.label[0]} y={line.label[1] - 13}>{line.category}</text>
        </g>
      ))}
      {lines.map((line, index) => line.stations.map(({ product, at, on }, i) => (
        <g
          key={product.id}
          className={`${styles.station} ${on ? '' : styles.off} ${lit && on ? styles.lit : ''} ${named && on ? styles.named : ''}`}
          style={{ ...lineOf(index), animationDelay: `${500 + index * 110 + i * 70}ms` }}
          transform={`translate(${at[0]} ${at[1]})`}
          onClick={() => onOpen(product.id)}
        >
          <circle r={14} />
          <circle r={6.5} />
          <text y={25}>{product.title}</text>
        </g>
      )))}
    </svg>
  );
};
