# 정산 확정·별도 정정 검증 결과

검증일: 2026-11-19 (Asia/Seoul)

## 구현 범위

관리자 월 확정·최신 대상 명세, 확정 원정산의 비교 검토·차액 등록·반대 부호 취소, 원본 불변성·멱등·동시 변경 감지·감사 원자성, 관리자 모달·누적 반영 합계, 승인 근태 정정에서 직원·월 전달을 구현했다. 실제 지급·공제·환수·세금·Excel 확장은 포함하지 않는다.

## 실행 결과

| 검증 | 결과 |
| --- | --- |
| 정산·임금·관리자 조회 조건 단위 테스트 | 4파일 30개 통과 |
| 정산 통합 테스트 | 계약 시급 통합(0013) 구조에서 최종 9개 통과 |
| 기존 임금·근태 정정·시급/계약·스키마 통합 테스트 | 시급 통합 전 4파일 42개 통과 |
| 정산·근태 정정·임금 브라우저 회귀 | 시급 통합 전 3파일 8개 통과. 통합 후 정산·임금 2파일 6개 재검증 통과 |
| 화면 크기 | 정산 작업을 1440/1024/390/320px에서 실행, 모달·사유 입력 보존·가로 넘침 확인 |
| 정적 검사 | lint, typecheck, production build 통과 |
| 마이그레이션 | Drizzle SQL·스냅샷·journal 생성, 로컬 전용 테스트 DB 및 구성된 로컬 개발 DB에 0012 적용 성공 |
| 변경 형식 | `git diff --check` 통과 |

초기 검증은 `wms_auth_test` 전용 DB를 사용했다. 검증 도중 별도 작업에서 시급을 계약에 통합하는 0013 변경이 추가되어, 정산 테스트의 시급 변경 경로를 계약으로 변경했다. 이후에는 동시 테스트 충돌을 피하도록 `wms_settlement_test` 독립 DB에 0013까지 적용하고 정산 통합 9개·단위 30개·정산/임금 브라우저 6개를 재검증했다. 개발 DB에는 테스트 데이터를 입력하지 않았다. 실제 운영 DB·실사용자 지급 내역에 대한 검증은 수행하지 않았다.

## 주요 검증 내용

- 과거 UNRESOLVED 버전을 보존하며 최신 계산만 확정하고, 입력 변경·대상 직원 누락·저장 합계/라인 불일치를 차단한다. 확정 요청 재전송은 기존 명세를 반환한다.
- 추가·감액·0원 차액과 십진 정밀도, 누적 정정 차감, 취소 후 재정정, 원정산·라인·이벤트·검토의 불변성을 검증했다.
- 동일 요청 키 재전송, 다른 내용의 키 재사용, 동시 등록, 오래된 revision·fingerprint, 중복 취소를 검증했다.
- 계산 행을 잠근 동시 작성자와 월 확정을 실행하여 확정 중 라인 변경을 검출하고 월 확정을 롤백하는지 확인했다.
- 승인된 근태 정정의 퇴근 변경이 비교 계산에 반영되며 원본 이벤트·확정 금액은 보존되는지 검증했다.
- 감사 INSERT 실패 후 조정도 롤백하며, 근거 미검증 레거시 조정은 원문을 조회하되 신규 정정을 보류한다.
- 비관리자·비로그인·외부 출처·잘못된 JSON·과잉 필드·없는 검토 참조를 차단한다.
- 화면에서 직원·월·원정산 버전, 비교 금액·차액·미확정 사유·빈 이력·충돌 오류를 확인했다. 검색 후 상세 근거, 상세 닫기 후 목록 조건, 적용 전 검색 입력과 적용 조건 구분, 새로고침 후 모달 사유 보존을 확인했다.

## 함께 확인한 기존 실패

`tests/integration/workspace-management.test.ts` 전체 실행은 8개 중 6개 통과·2개 실패했다.

1. 81행: 직원별 캘린더 배정에 따른 ‘담당 휴일’을 기대한다. 현재 공통 캘린더 조회 모델과 기대값이 다르다.
2. 89행: 근무 설정 화면의 ‘정책 적용 이력’ 섹션을 기대한다. 현재 조회 결과에는 해당 제목의 섹션이 없다.

이번 정산 조회 변경만 임시 제외한 관리 조회 코드로 두 테스트를 다시 실행해 동일 실패를 재현한 뒤 원래 코드를 복원했다. 이 두 테스트의 기대값과 기존 캘린더·정책 화면 정합성은 이번 정산 변경에서 수정하지 않았다. 전체 통합 테스트가 모두 통과했다고 보고하지 않는다.

## 실행 명령

```sh
npm run test -- src/modules/settlement src/modules/payroll src/modules/workspace/management-ui.test.ts
TEST_DATABASE_URL=postgresql://wms:wms_dev@localhost:5433/wms_auth_test npm run test:integration -- tests/integration/settlement.test.ts tests/integration/payroll.test.ts tests/integration/corrections.test.ts tests/integration/compensation.test.ts tests/integration/schema.test.ts
TEST_DATABASE_URL=postgresql://wms:wms_dev@localhost:5433/wms_auth_test npm run test:integration -- tests/integration/settlement.test.ts
TEST_DATABASE_URL=postgresql://wms:wms_dev@localhost:5433/wms_auth_test npm run test:e2e -- tests/e2e/settlement.spec.ts tests/e2e/corrections.spec.ts tests/e2e/payroll.spec.ts
npm run lint
npm run typecheck
npm run build
```

최종 정산 통합 재실행은 계산 행 잠금·동시 라인 변경 테스트 추가 및 계약 시급 통합 후 수행했다. 독립 DB 재검증 명령은 위 명령의 DB 이름을 `wms_settlement_test`로 바꾸어 실행했다. 스크린샷은 `test-results/settlement-{1440,1024,390,320}.png`에 생성했다. 해당 출력은 테스트 산출물이며 저장소에 커밋하지 않는다.
