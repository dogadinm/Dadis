export interface AudioDevice {
  id: string;
  label: string;
}

export interface DeviceList {
  inputs: AudioDevice[];
  outputs: AudioDevice[];
}

export interface AudioDevices {
  readonly supportsOutput: boolean;
  list(): Promise<DeviceList>;
  watch(onChange: () => void): () => void;
  monitor(
    inputId: string,
    signal: AbortSignal,
    onLevel: (level: number) => void,
    onEnded?: () => void,
  ): Promise<void>;
  playTest(outputId: string, signal: AbortSignal): Promise<void>;
}
