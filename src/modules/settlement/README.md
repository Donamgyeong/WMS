# settlement

관리자 전용 월 확정·불변 확정 명세·별도 정정 비교 및 차액·취소 기록을 제공한다.

- `domain.ts`: 정확한 부호 포함 십진 합계·차액, 요청 검증
- `service.ts`: 최신 대상 전체 확정, 입력 재검증, 별도 검토, 멱등 조정·취소와 감사 트랜잭션
- `http.ts`: 서버 ADMIN·출처·JSON 검사, 비캐시 응답
- `editor.tsx`: 기존 관리자 정산 화면의 공통 모달 스타일을 사용하는 작업 UI

원정산·라인·원본 이벤트를 수정하지 않는다. 최신 비교 산정액에서 원정산과 누적 정정액을 뺀 차액만 기록한다. 미확정·0원·미검증 레거시 조정은 신규 등록을 보류한다. 감액은 실제 급여 공제·환수 승인이 아니다.

[구현 계약](../../../docs/settlement-adjustment-plan.md) · [DB 설계](../../../docs/database-schema.md) · [검증](../../../docs/settlement-test-results.md)
