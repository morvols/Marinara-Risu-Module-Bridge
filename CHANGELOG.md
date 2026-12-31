# Changelog

`Marinara-Risu-Module-Bridge`의 버전별 변경 이력입니다. 설치·사용법 및 아키텍처 개요는 [README.md](./README.md)를 참고하세요.

## v0.4.5
- 특정 캐릭터봇·모듈 종속 내용(코드 주석, CSS 셀렉터, 기본 감지 태그, UI 예시 문구, 테스트 픽스처, 문서)을 모두 제거해 범용 리스 브리지 확장으로 정리
- `extension.css`: 특정 클래스 선택자 대신 범용 `.mrisu-rendered-view select` / `option` / `optgroup` 대비 보정 적용
- `src/03b-lua-runtime.js`: 자체 JSON 라이브러리를 내장하지 않는 Lua 모듈도 동작하도록 경량 전역 `json` 테이블(`json.decode`/`json.encode`) 및 `hasEditListeners(type)` 추가
- `src/05-runtime-hook.js`: `hasRisuIndicators()`에서 특정 봇 태그를 제거하고 범용 HTML/CBS 마커, Lua `editdisplay` 리스너, 모듈 정규식(`editdisplay`/비상태기록 `editoutput`) 기반 동적 판별로 전환
- `src/06-ui.js`: 보조 모듈 네임스페이스 예시를 `CHAR_ASSET`으로 변경하고, 추가 글로벌/채팅 변수 패널이 특정 변수명 대신 장착된 보조 모듈 로어북의 `{{getglobalvar::*}}`/`{{getvar::*}}` 참조 변수를 자동 탐색하도록 일반화
- `tests/verify-bridge.mjs`: 외부 바이너리 파일 없이 RPack, `.charx`, `.risum` 에셋 전용 모드, PNG 가드, 확장 CBS, 동적 로어북 청크, Lua `json`/`onFormSubmit`/`onOutput`/`listenEdit`, 다중 브라우저 동기화, 빈 스프라이트 캐싱/`429` 백오프/`destroy()` 가드를 모두 검증하는 합성 테스트 스위트로 교체

## v0.4.4
- `editoutput`/`editdisplay` 정규식 치환 직후마다 읽기 전용 CBS 평가(`onAfterReplace`)를 수행하도록 수정해, 선행 `<order -100>` 패널 정규식이 삽입한 미평가 CBS를 후행 정규식이 먼저 잘라내며 닫는 괄호(`}}`)가 노출되던 버그 해결
- `{{button::라벨::트리거}}` 출력에 리스 기본 클래스 `button`을 함께 부여(`class="button mrisu-trigger-btn"`)
- `extension.css`에 `.mrisu-rendered-view .mrisu-trigger-btn` 고대비 다크 버튼 스타일과 라이트 테마 대응 `<select>`/`<option>` 배경·글자색 보정 추가

## v0.4.3
- 구버전 임포트 데이터(캐릭터 카드 확장 필드 또는 스토리지)에 남아 있는 `[object Object]` 토글 항목을 읽기·병합·렌더링 단계에서 자동 필터링(`MRisu.sanitizeTogglesSchema`)

## v0.4.2
- 자체 스프라이트가 0개인 캐릭터에서 `GET /api/sprites/mrisu_<characterId>`의 빈 응답(`[]`)이 캐시되지 않아 발생하던 무한 `requestAnimationFrame` 요청 루프 및 연쇄 `HTTP 429` 수정
  - `fetchServerSpritesWithStatus` 도입, 정상 빈 응답도 `urlCacheByCharacter`에 빈 `Map`으로 캐싱해 최초 1회만 조회
  - 동일 캐릭터 중복 조회 병합(`preloadInFlight`) 및 `HTTP 429`/일시 오류 백오프(`preloadRetryAfter`, 최소 15초) 적용
- 전역 종료 플래그(`MRisu.destroyed`) 도입으로 비활성화 이후 진행 중이던 비동기 콜백·타이머·렌더링·`createApi()`·체이닝된 `window.fetch` 재실행 차단
- `onCleanup()`의 명명 함수 표현식 참조 `ReferenceError`를 `const wrappedFetch` 보관 방식으로 수정해 원본 `window.fetch` 정상 복구

## v0.4.1
- `.risum`/`.charx` 에셋 전용 보조 모듈 등록 모드(`assetsOnly`) 추가
  - 기존 모듈의 충돌하는 로어북·정규식·트리거·토글을 제외하고 이미지 에셋만 `/api/sprites/mrisu_mod_<moduleId>`에 업로드
  - 에셋 네임스페이스 지정(`customNamespace`), 원본 에셋명 보존(`assetNames` -> `{{module_assetlist::NS}}` 매칭), 에셋 카드 CSS(`{limit}`/`{border}`/`{background}` 치환 및 폴백) 유지 옵션, `@@depth 0` 에셋 출력 지시문 추출·합성 및 기본 ON(`=check=1`) 단독 토글 생성
- 장문 컨텍스트 모델을 위한 동적 로어북 청크 상한 확장: `mrisu_dyn_sys_0..15` (16슬롯 × 9,000자 = 144KB) + `mrisu_dyn_d0_0..11` (12슬롯 × 9,000자 = 108KB), `token_budget` 최소 `65536` 보장
- `risuai.toggles`가 빈 객체(`{}`)일 때 `[object Object]`로 문자열화되던 파서 버그 수정 및 체크박스 기본값 지정(`=check=1`) 지원
- 미변환 `<img="...">` 단축 문법 폴백 및 존재하지 않는 에셋의 빈 `<table class="asset-table">` 정리 추가

## v0.4.0
- 대용량 채팅 변수 저장소(`chat.metadata.mrisuVars`) 도입으로 `macroVariables` 단일 값 10,000자 제한 우회 (9,000자 이하 변수만 미러링)
- 고급 CBS 인터프리터 확장: `{{#each}}`, `{{slot::...}}`, `{{range::n}}`, `{{? 수식}}`, 수학 함수, 배열/딕셔너리 유틸, 문자열 함수, 시간/채팅 컨텍스트 매크로, `{{module_assetlist::...}}`, `{{button::...}}`, 쓰기 태그 보존(`allowVarWrite`)
- `fengari` Lua 5.3 브라우저 런타임 번들(`src/03b-lua-runtime.js`) 및 호스트 함수(`getChatVar`, `setChatVar`, `getGlobalVar`, `cbs`, `getPersonaName`, `getChatLength`, `getChat`, `setChat`, `addChat`, `removeChat`, `listenEdit`, `reloadDisplay`, `alertNormal`) 연동
- 동적 로어북 프리렌더링(`mrisu_dyn_*`) 브리지 도입 (`POST /api/generate`, `POST /api/generate/dryRun` 직전 평가)
- 안전한 HTML/SVG/폼 렌더링 확장 및 `[risu-trigger]`·`form[risu-form]` DOM 이벤트 위임
- `editoutput` 상태 기록 정규식(`<order N>` 정렬, `isStateWriterRegex` 분리) 및 Lua `onOutput`/`onInput`/`editDisplay` 파이프라인 연결

## v0.3.0
- 독립 `.module.charx` / `.risum` 보조 모듈 자동 판별(`isStandaloneModule`) 및 로어북 중복 제거(`dedupeLoreEntries`)
- 보조 모듈 라이브러리 및 다중 캐릭터 탈부착: 에셋은 `/api/sprites/mrisu_mod_<moduleId>`에 1회 저장해 공유하고, 장착 시 전용 로어북과 안전한 프롬프트 전용 정규식을 자동 연결·해제 시 일괄 정리
- 토글 DSL 및 CBS 확장: `=divider=라벨=`, `checkbox` 별칭, `{{#when::toggle::키}}`, `{{#when::keep::...}}`, `{{#if {{not_equal::...}}}}` 컴파일 수정
- `@@depth`·`@@role`·`@@dont_activate` 로어북 데코레이터를 마리나라 `position: 2` (`at_depth`) 설정으로 매핑
- 토글 탭에 추가 글로벌/채팅 변수 설정 UI 및 외부 디스플레이 필터 훅(`globalThis.__MRisuDisplayFilters`) 추가
- 내장 카드·모듈 데이터가 없는 순수 PNG 이미지 업로드 시 안내 오류 가드 추가

## v0.2.0
- 서버 저장소 및 다중 브라우저 동기화 구현
  - 이미지 에셋을 브라우저 `IndexedDB` 대신 마리나라 격리 네임스페이스(`/api/sprites/mrisu_<characterId>`)에 업로드·서빙
  - 핸들 충돌 및 접두사 제거 규칙 회피를 위해 `MRisu.toSpriteHandle`(`a_` 접두사 + 유니코드 해시) 적용
  - 모듈 정의를 캐릭터 카드 `data.extensions.mrisu_module`과 `marinara.storage`(750KB 초과 시 자동 경량화)에 저장
  - 기존 로컬 `IndexedDB` 에셋의 1클릭 `서버 저장소로 이전` 마이그레이션 및 삭제 시 일괄 정리 추가

## v0.1.2
- 대상 마리나라 캐릭터 목록 미표시 오류 수정 (`GET /api/characters/catalog?view=summary` 우선 조회 및 `{ items, hasMore }` 페이지네이션 폴백)
- 캐릭터 목록 조회 실패·미선택 시 드롭다운 안내 문구 및 실행 차단 가드 추가

## v0.1.1
- 메시지 편집·스트리밍 진입/취소 시 `.mrisu-rendered-view` 중복·잔류 버그 수정
- 토글 설정 아코디언(`.mrisu-toggle-group`) 하단 입력창/선택창 잘림 수정 (`flex-shrink: 0`, `overflow: visible`)
- 라이트 테마 말풍선 글자 대비 수정 및 활성 채팅 페르소나 이름 조회(`{{user}}` 치환)
- HTML 블록 내부 유효 엔티티 이중 이스케이프 수정 및 인사말 내장 에셋 초기 `404` 요청 방지

## v0.1.0
- 초기 구현: RPack 256바이트 디코더, ZIP(`.charx`)·`.risum` 파서, 마리나라 캐릭터/로어북 등록 임포터
- 리스 토글 DSL 파서 및 설정 패널 UI, CBS 런타임 평가기 및 마리나라 네이티브 `{{#if var:...}}` 정적 컴파일러, `backgroundHTML` 스타일 주입, React 안전 디스플레이 렌더러, `POST /api/generate` 직전 `macroVariables` 동기화 훅
- `확장 서랍` 자동 수납 호환 직계 `position: fixed` 런처 버튼(`#mrisu-launcher`) 구현
