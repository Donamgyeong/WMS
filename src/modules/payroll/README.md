# payroll

담당: 관리자 전용 계약(시급 포함) 이력과 임금 계산.

기능 구현 시 필요한 `domain`, `service`, `repository`, `validation` 파일을 추가한다. 계산 규칙의 단위 테스트는 대상 코드 옆에 `*.test.ts`로 작성한다. 구체적인 의존성 및 권한 규칙은 [전체 설계](../../../docs/architecture.md)를 따른다.

임금 엔진은 `engine.ts`(순수 계산), `money.ts`(정확한 분수), `calculation-service.ts`(원본 재생·버전 저장), `calculation-http.ts`(관리자 API), `calculation-editor.tsx`(월 계산 화면)로 구성한다. 시급은 계약 등록·새 버전 생성에서 함께 지정하며 별도 시급 등록은 종료했다. 계산 의미·정책 설정·미정 처리와 테스트는 [상세 설계](../../../docs/payroll-engine-plan.md)를 따른다.
