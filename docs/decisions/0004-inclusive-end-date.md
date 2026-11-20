# 종료일 포함 표기와 저장 변환

2026-11-20 사용자 결정(A안). 계산·근태 규칙과 미정 정책은 바꾸지 않는다.

## 결정

- 화면·API에서 사용자가 입력하고 읽는 **종료일은 그 날을 포함**한다. “종료일 (제외)” 표기는 쓰지 않는다. 시작일과 같은 날도 유효한 기간(하루)이다.
- DB 저장과 계산 내부는 **기존 반개구간 `[시작, 종료)`을 유지**한다. `effective_to`·`period_end`와 `daterange(...,'[)')` 겹침 방지, `from < to` CHECK, 계산식의 `day < effectiveTo`는 바꾸지 않는다. 마이그레이션은 없다.
- 기존 저장값, 정책·계약 원문, 감사 로그, 확정 정산 스냅샷은 보존한다. 감사 로그 JSON 원문은 변환하지 않는다.

## 반드시 변환해야 하는 경계

`src/shared/time/inclusive-end.ts`의 `toExclusiveEnd`(입력 → 저장, +1일)와 `toInclusiveEnd`(저장 → 표시, −1일)만 사용한다. 직접 날짜를 더하고 빼지 않는다. 변환을 빠뜨리면 하루가 어긋나므로 아래 경계는 모두 변환 대상이다.

| 경계 | 방향 | 위치 |
| --- | --- | --- |
| 적용 종료일 입력 (정책·직원 배정·계약·캘린더 배정) | 입력 → 저장 | `admin-management/domain.ts` `period`, `calendar/domain.ts` `period`, `payroll/service.ts` |
| 조회·일괄 등록 기간 `from`/`to` (근로시간·하위 관리·캘린더·개인 근태) | 입력 → 내부 | `worktime/http.ts`, `workspace/management-domain.ts`, `calendar/domain.ts` `range` |
| 편집 폼의 기존 종료일 미리 채움 | 저장 → 표시 | `admin-management/editor.tsx`, `calendar/editor.tsx`, `payroll/editor.tsx` |
| 화면·표·오류 메시지·내보내기의 기간 표시, 정산 기간 | 저장 → 표시 | `workspace/management-service.ts`, `dashboard-*`, `payroll/domain.ts` |
| 화면이 API·링크로 조회 기간을 보낼 때 | 내부 → 전송 | `workspace/management.tsx`, `calendar/personal.tsx` 등 |

월 정산은 정산월만 입력하며, 정산 기간은 `2026-11-01 ~ 2026-11-30`처럼 말일로 표시한다. 저장값 `period_end`는 다음 달 1일 그대로다.

## 유지하는 것

- 내부 함수의 `{ from, to }`는 여전히 `to` 제외다. 서비스·계산 모듈의 시그니처와 비교식을 바꾸지 않는다. 사용자 입력을 받는 파서만 포함 기준이다.
- 시각 구간(휴가 시작·종료 시각, 근로 구간)은 날짜가 아니므로 대상이 아니다.
- 검증 규칙: 종료일 ≥ 시작일. 최대 366일 조회 제한은 포함 일수 기준 366일이다.

## 검증

단위 테스트(`inclusive-end.test.ts` 및 각 도메인 테스트)와 통합 테스트에서 종료일 당일 포함, 시작일=종료일, 월말·연말·윤년, 겹침 오류 메시지의 표기, 기존 저장값의 표시를 확인한다.
