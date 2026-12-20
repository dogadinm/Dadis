import type { ReactNode } from "react";
import { Landscape } from "../../shared/art/Landscape";

interface RoomSceneProps {
  title: string;
  subtitle: ReactNode;
  status?: ReactNode;
  children: ReactNode;
  controls: ReactNode;
}

export function RoomScene({ title, subtitle, status, children, controls }: RoomSceneProps) {
  return (
    <section className="scene" aria-labelledby="room-title">
      <Landscape />
      <div className="scene-heading">
        <div className="room-title">
          <h1 id="room-title" title={title}>
            {title}
          </h1>
          <div className="room-subtitle">{subtitle}</div>
        </div>
        {status}
      </div>
      {children}
      <div className="controls">{controls}</div>
    </section>
  );
}
