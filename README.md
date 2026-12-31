# Marinara-Risu-Module-Bridge

리스AI(RisuAI)의 모듈봇(`.charx`)과 보조 모듈(`.module.charx`, `.risum`)을 마리나라 엔진(Marinara Engine v2.5+)에서 변환·구동하기 위한 범용 외부 확장(External Extension)입니다.

현재 배포 버전: `v0.4.5` | 변경 이력: [CHANGELOG.md](./CHANGELOG.md)

## 핵심 기능
- 캐릭터·로어북·프롬프트 정규식 변환: 마리나라 순정 규격으로 변환 가능한 요소는 정식 데이터(캐릭터 카드, 로어북, 프롬프트 전용 정규식)로 등록하고 폴더 더미·중복 로어북을 자동 정리합니다.
- 보조 모듈 라이브러리 및 에셋 전용 추출: 독립 `.module.charx`/`.risum`을 여러 캐릭터에 탈부착할 수 있으며, 구버전 모듈에서 충돌하는 로어북·정규식·트리거를 제외하고 이미지 에셋·CSS·`@@depth 0` 출력 지시문만 추출하는 `에셋 전용 보조 모듈` 모드를 지원합니다.
- 고급 CBS 및 `fengari` Lua 5.3 런타임: `#when`/`#if`/`#each`, 배열·딕셔너리·수식 CBS, 경량 전역 `json`(`decode`/`encode`), `triggerlua` 기반 상태 갱신(`onInput`, `onOutput`, `onFormSubmit`, `risu-trigger`)과 `editdisplay` 포매팅을 브라우저에서 직접 구동합니다.
- 대용량 동적 로어북 프리렌더링: 생성 직전 키워드·조건·CBS를 평가해 `mrisu_dyn_sys_0..15`(144KB) + `mrisu_dyn_d0_0..11`(108KB) 청크 변수로 주입해 장문 컨텍스트 환경에서 로어북 잘림을 방지합니다.
- 서버 저장소 및 다중 브라우저 동기화: 이미지 에셋과 모듈 정의를 마리나라 서버의 격리 네임스페이스에 저장해 SSH 설정 없이 모든 브라우저·기기에서 동기화합니다.
- 안전한 HTML/SVG/폼 렌더링 및 라이트 테마 보정: `<svg>`, `<form>`, `<select>`, `<button>` 렌더링, 정규식별 CBS 즉시 평가, 범용 고대비 버튼·드롭다운 스타일, `globalThis.__MRisuDisplayFilters` 외부 필터 훅을 제공합니다.

## 설치 방법
- 방법 A (GitHub 확장 관리자): 저장소 주소 `https://github.com/morvols/Marinara-Risu-Module-Bridge`를 등록해 설치·업데이트합니다.
- 방법 B (수동 폴더/ZIP 가져오기):
  1. 마리나라 `Settings` -> `Addons` -> `External Extensions`로 이동합니다.
  2. `manifest.json`, `extension.css`, `extension.js`가 포함된 폴더 또는 ZIP을 가져옵니다.
  3. 권한(`full_page_access`)과 SHA-256 해시를 확인한 뒤 활성화(`Review and Run`)합니다.

`확장 서랍` 호환성: 런처 버튼(`#mrisu-launcher`)을 `document.body` 직계 `position: fixed` 요소로 마운트하고 `extension.css`를 분리해 두어 `확장 서랍`에서 자동으로 감지·수납됩니다.

## 사용 방법
1. 우측 하단 `RS` 버튼(또는 `확장 서랍` 내 아이콘)을 열어 관리 모달을 엽니다.
2. `가져오기 (.charx / .risum)` 탭에서 파일을 선택한 뒤 용도에 맞는 모드를 고릅니다.
   - `새 캐릭터로 등록 + 모듈/에셋 연결`: 순정 카드·로어북·프롬프트 정규식을 등록하고 에셋·모듈을 서버에 연결합니다.
   - `에셋 전용 보조 모듈로 등록`: 기존 모듈의 로어북·정규식·트리거·토글을 제외하고 이미지 에셋, 선택적 `.asset-table` CSS, 기본 ON 에셋 출력 지시문만 추출해 라이브러리로 등록합니다 (네임스페이스 예: `CHAR_ASSET`).
   - `전체 보조 모듈로 등록`: `.module.charx`/`.risum`의 로어북·정규식·토글·에셋을 모두 라이브러리 모듈로 등록합니다.
   - `기존 캐릭터 업데이트` / `기존 캐릭터에 모듈/에셋만 연결`: 이미 등록한 캐릭터에 모듈·에셋만 갱신하거나 연결합니다.
3. 채팅방을 연 뒤 `현재 캐릭터 토글` 탭에서 토글과 보조 모듈이 참조하는 추가 글로벌/채팅 변수(자동 감지 + 수동 추가)를 조정하면 채팅 메타데이터(`macroVariables`)와 화면이 즉시 갱신됩니다.
4. `모듈 & 에셋 관리` 탭에서 보조 모듈 장착·해제, 서버 동기화 상태 확인, 에셋 샘플 미리보기, 구버전 로컬(`IndexedDB`) 에셋의 `서버 저장소로 이전`, 모듈/에셋 삭제를 수행할 수 있습니다.

## 서버 저장소 및 동기화 구조
- 캐릭터 에셋: `POST /api/sprites/mrisu_<characterId>` (격리 네임스페이스, 기존 표정 스프라이트·갤러리와 분리)
- 보조 모듈 에셋: `POST /api/sprites/mrisu_mod_<moduleId>` (1회 업로드 후 다중 캐릭터 공유)
- 모듈 정의: 캐릭터 카드 `data.extensions.mrisu_module` + `marinara.storage` (750KB 초과 시 무거운 필드를 카드 확장 필드에 위임)
- 대용량 채팅 변수: `chat.metadata.mrisuVars` (9,000자 이하 변수만 `chat.metadata.macroVariables`에 미러링)
- 빈 스프라이트 캐싱 및 백오프: 스프라이트가 0개인 캐릭터는 빈 응답을 캐싱해 반복 조회를 막고, `HTTP 429`/일시 오류 시 최소 15초 백오프를 적용합니다.

## 프로젝트 구조
```text
Marinara-Risu-Module-Bridge/
├── manifest.json             # Marinara External Extension 매니페스트 (full_page_access)
├── package.json              # 빌드·테스트 스크립트 및 devDependencies (esbuild, fengari)
├── extension.css             # 런처, 모달, 토글, 범용 버튼/드롭다운, React 안전 숨김 스타일
├── extension.js              # src/에서 빌드된 단일 배포 번들 (fengari Lua 5.3 포함)
├── src/
│   ├── 01-rpack-charx.js     # RPack 디코더, ZIP/.risum/.charx 파서, 토글 DSL 및 정제 유틸
│   ├── 02-asset-db.js        # 서버 스프라이트 저장소, 빈 응답 캐싱/백오프, 카드 확장 동기화
│   ├── 03-cbs-engine.js      # 확장 CBS AST 파서, 런타임 평가기, Marinara {{#if}} 컴파일러
│   ├── 03b-lua-runtime.js    # fengari Lua 5.3 세션, 전역 json 유틸, 호스트 브리지
│   ├── 04-marinara-api.js    # Marinara API 래퍼, 임포트/보조 모듈 관리, 동적 로어북 청크
│   ├── 05-runtime-hook.js    # fetch 인터셉터, 종료 가드, 정규식별 CBS 평가, 디스플레이 렌더러
│   └── 06-ui.js              # 드래그 가능한 직계 런처 버튼 및 3탭 관리 모달
├── scripts/
│   └── build.mjs             # fengari 번들링 + src/ 통합 빌드 및 CSS 크기 검증
├── tests/
│   └── verify-bridge.mjs     # 외부 파일 의존성 없는 범용 합성 통합·회귀 테스트
├── CHANGELOG.md              # 버전별 상세 변경 이력
└── README.md
```

## 로컬 빌드 및 검증
```bash
npm run build
npm test
```

## 변경 이력
전체 버전별 업데이트 내역은 [CHANGELOG.md](./CHANGELOG.md)에서 확인할 수 있습니다.
