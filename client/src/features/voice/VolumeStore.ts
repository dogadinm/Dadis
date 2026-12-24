// Remembers how loud the user wants to hear each person. 1 is the original volume.
export interface VolumeStore {
  loadVolume(person: string): number;
  saveVolume(person: string, volume: number): void;
}
