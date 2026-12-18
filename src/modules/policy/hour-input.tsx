"use client";
import { useState } from "react";
import { hoursToMinutes, minutesToHours } from "./units";

/** 시간 단위로 입력하고 분 문자열로 저장하는 입력. 입력 중인 소수점 같은 중간 상태를 유지하려고 입력 문자열을 따로 둔다. */
export function HourInput({ name, minutes, onChange, max, min = 0, required }: { name: string; minutes: string; onChange: (minutes: string) => void; max: number; min?: number; required?: boolean }) {
  const [text, setText] = useState<string | null>(null);
  // 입력 문자열이 현재 분 값과 일치할 때만 입력 문자열을 보여 준다(폼이 다시 채워지면 분 값을 시간으로 변환해 표시).
  const shown = text !== null && hoursToMinutes(text) === minutes ? text : minutesToHours(minutes);
  return <input name={name} type="number" inputMode="decimal" step="any" min={min} max={max} required={required} value={shown} onChange={e => { setText(e.target.value); onChange(hoursToMinutes(e.target.value)); }} />;
}
