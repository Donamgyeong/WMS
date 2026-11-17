# calendar

공휴일·대체공휴일·회사 휴일, 직원별 캘린더 배정·근무/휴무 일정과 개인 화면을 담당한다. 휴가·반차는 저장된 외부 데이터를 읽는다.

- `domain.ts`: 입력 검증·기간 적용·예상 퇴근 계산(클라이언트에서도 사용하는 순수 함수).
- `service.ts`, `http.ts`: 관리자 편집·revision·변경 이력·본인 일정 조회.
- `editor.tsx`: 관리자 등록/변경/제외·일괄 변경 미리보기·최근 변경 이력.
- `personal-service.ts`, `personal-http.ts`: 본인 근태 상세·예상 퇴근 조회. 기존 근로시간·출퇴근 서비스 재사용.
- `personal.tsx`, `personal.module.css`, `estimate-panel.tsx`: 개인 캘린더·기간별 근태·대시보드 예상 퇴근.

적용 기간은 시작 포함·종료 제외다. 변경은 기존 근태·계산·정산을 자동 재작성하지 않는다. 미정 정책은 NULL/보류로 유지한다. 상세 범위·API·검증은 [기능 문서](../../../docs/calendar-personal.md)를 참고한다.
