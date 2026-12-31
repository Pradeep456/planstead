import type { PlanInfo } from '../../shared.ts'

// A drawing uses x to the right and y toward the front door. The viewer uses
// these as Three.js X and Z, with Y reserved for height above the floor.
export type Rect = [left: number, back: number, right: number, front: number]
export type View = [name: string, x: number, y: number, lookX: number, lookY: number]
export type Opening = [kind: 'window' | 'slider' | 'entry' | 'garage' | 'closed' | 'door', ...Rect]
export type ItemKind = 'sofa' | 'chair' | 'side' | 'coffee' | 'rug' | 'media' | 'plant' | 'dining'
  | 'kitchen' | 'range' | 'sink' | 'fridge' | 'island' | 'desk' | 'wardrobe' | 'bed' | 'chest'
  | 'toilet' | 'vanity' | 'shower' | 'bath' | 'washer' | 'table' | 'bench' | 'linen'
export type Item = [kind: ItemKind, ...bounds: Rect, turn?: number]
export type Picture = [print: 'art' | 'arch' | 'sunset', x: number, y: number, width: number, turn: number]
export type Layout = {
  label: string
  height: number
  slabs: Rect[]
  tile: Rect[]
  garage?: Rect
  stairs?: Rect
  openings: Opening[]
  rooms: View[]
  items: Item[]
  pictures: Picture[]
  finish?: 'stone' | 'oak'
}
export type Calibration = Layout & { pixelsPerFoot: number; stairs: Rect }
export type Floor = Layout & { walls: Rect[] }
export type Position = [x: number, z: number]
export type Entrance = {
  opening: number
  inward: Position
  // Threshold, first standing position inside, then the route to room zero.
  path: Position[]
}
export type TourFloor = Floor & { routes: Position[][]; entrance?: Entrance }
export type Profile = {
  info: PlanInfo
  levels: [Calibration, Calibration]
}
export type Home = {
  info: PlanInfo
  floors: TourFloor[]
  lighting?: 'bright' | 'warm' | 'soft'
}
