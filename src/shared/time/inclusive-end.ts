/**
 * 종료일 표기 규칙: 화면·API 입력과 표시는 종료일을 포함하고, DB·계산 내부는 종료일을 제외하는 반개구간 `[시작, 종료)`으로 저장한다.
 * 사용자 입력은 `toExclusiveEnd`로 저장값이 되고, 저장값은 표시 직전에 `toInclusiveEnd`로 되돌린다.
 * 결정 근거는 docs/decisions/0004-inclusive-end-date.md를 따른다.
 */
const DAY = 86_400_000;
const shift = (day: string, days: number) => new Date(Date.parse(`${day}T00:00:00Z`) + days * DAY).toISOString().slice(0, 10);

/** 포함 종료일(사용자 입력)을 저장용 제외 종료일(다음 날)로 바꾼다. 종료일이 없으면(무기한) null을 그대로 둔다. */
export function toExclusiveEnd(inclusiveEnd: string): string;
export function toExclusiveEnd(inclusiveEnd: string | null | undefined): string | null;
export function toExclusiveEnd(inclusiveEnd: string | null | undefined) { return inclusiveEnd ? shift(inclusiveEnd, 1) : null; }

/** 저장된 제외 종료일을 화면·API 표시용 포함 종료일(전날)로 바꾼다. 종료일이 없으면(무기한) null을 그대로 둔다. */
export function toInclusiveEnd(exclusiveEnd: string): string;
export function toInclusiveEnd(exclusiveEnd: string | null | undefined): string | null;
export function toInclusiveEnd(exclusiveEnd: string | null | undefined) { return exclusiveEnd ? shift(exclusiveEnd, -1) : null; }
