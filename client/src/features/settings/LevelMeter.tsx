import { MIN_THRESHOLD_DB } from "../../shared/activation";

interface LevelMeterProps {
  level: number;
  active: boolean;
  thresholdDb?: number;
}

function meterPercent(db: number) {
  return ((db - MIN_THRESHOLD_DB) * 100) / -MIN_THRESHOLD_DB;
}

export function LevelMeter({ level, active, thresholdDb }: LevelMeterProps) {
  const measuredDb = 20 * Math.log10(level);
  const db = Math.max(MIN_THRESHOLD_DB, Math.min(0, Math.round(measuredDb)));
  const reading = db === MIN_THRESHOLD_DB ? `≤${MIN_THRESHOLD_DB} дБ` : `${db} дБ`;
  const above = thresholdDb !== undefined && measuredDb >= thresholdDb;
  const comparison = above ? "выше порога" : "ниже порога";
  return (
    <div className="mic-level">
      <div
        role="meter"
        aria-label="Уровень микрофона"
        aria-valuenow={db}
        aria-valuetext={active && thresholdDb !== undefined ? `${reading}, ${comparison}` : undefined}
        aria-valuemin={MIN_THRESHOLD_DB}
        aria-valuemax={0}
      >
        <div className="meter-scale">
          <div className="meter-fill" style={{ clipPath: `inset(0 ${100 - meterPercent(db)}% 0 0)` }} />
        </div>
        {thresholdDb !== undefined && (
          <div className="meter-marker" style={{ left: `${meterPercent(thresholdDb)}%` }} />
        )}
      </div>
      <span className={above ? "above-threshold" : undefined}>{active ? reading : "Уровень"}</span>
    </div>
  );
}
