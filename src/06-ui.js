/* Direct-body launcher (auto-collected by 확장 서랍) and 3-tab management modal */

function el(tag, props, children) {
  const node = document.createElement(tag);
  if (props) {
    for (const [k, v] of Object.entries(props)) {
      if (k === "class") node.className = v;
      else if (k === "text") node.textContent = v;
      else if (k === "html") node.innerHTML = v;
      else if (k.startsWith("on") && typeof v === "function") node.addEventListener(k.slice(2).toLowerCase(), v);
      else if (v !== false && v != null) node.setAttribute(k, v === true ? "" : String(v));
    }
  }
  if (Array.isArray(children)) {
    for (const c of children) {
      if (!c) continue;
      node.appendChild(typeof c === "string" ? document.createTextNode(c) : c);
    }
  }
  return node;
}

function formatBytes(bytes) {
  const n = Number(bytes || 0);
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`;
  return `${(n / (1024 * 1024)).toFixed(2)} MB`;
}

MRisu.ui = {
  launcherEl: null,
  modalRoot: null,
  activeTab: "import",
  parsedFile: null, // { kind: "charx" | "risum", data, fileName }
  selectedToggleCharId: null,
  busy: false,

  mount() {
    if (typeof document === "undefined") return;

    // 1) Direct child <button> of document.body so 확장 서랍 auto-collects it
    const launcher = el("button", {
      id: "mrisu-launcher",
      class: "mrisu-launcher",
      type: "button",
      title: "Marinara Risu Module Bridge",
      "aria-label": "리스 모듈 브리지 열기",
      text: "RS",
    });
    this.applyLauncherPos(launcher, MRisu.state.launcherPos);
    this.bindLauncherDrag(launcher);
    document.body.appendChild(launcher);
    this.launcherEl = launcher;

    // 2) Modal root (hidden by default so 확장 서랍 doesn't misidentify it)
    const modalRoot = el("div", { id: "mrisu-modal-root", class: "mrisu-modal-root", hidden: true });
    document.body.appendChild(modalRoot);
    this.modalRoot = modalRoot;

    MRisu.runtime.onStatusChange = (activeCharId) => {
      if (this.launcherEl) {
        this.launcherEl.classList.toggle("mrisu-active", Boolean(activeCharId));
      }
      if (activeCharId && !this.selectedToggleCharId) {
        this.selectedToggleCharId = activeCharId;
      }
    };
    this.launcherEl.classList.toggle("mrisu-active", Boolean(MRisu.runtime.activeCharacterId));

    MRisu.onCleanup(() => {
      if (this.launcherEl && this.launcherEl.parentNode) this.launcherEl.parentNode.removeChild(this.launcherEl);
      if (this.modalRoot && this.modalRoot.parentNode) this.modalRoot.parentNode.removeChild(this.modalRoot);
      this.launcherEl = null;
      this.modalRoot = null;
    });
  },

  applyLauncherPos(btn, pos) {
    if (!pos || !Number.isFinite(pos.x) || !Number.isFinite(pos.y)) return;
    const maxX = Math.max(8, window.innerWidth - 52);
    const maxY = Math.max(8, window.innerHeight - 52);
    btn.style.left = `${Math.min(maxX, Math.max(8, pos.x))}px`;
    btn.style.top = `${Math.min(maxY, Math.max(8, pos.y))}px`;
    btn.style.right = "auto";
    btn.style.bottom = "auto";
  },

  bindLauncherDrag(btn) {
    let dragging = false;
    let moved = false;
    let startX = 0;
    let startY = 0;
    let origX = 0;
    let origY = 0;

    btn.addEventListener("pointerdown", (e) => {
      if (e.button !== 0) return;
      dragging = true;
      moved = false;
      startX = e.clientX;
      startY = e.clientY;
      const rect = btn.getBoundingClientRect();
      origX = rect.left;
      origY = rect.top;
      btn.setPointerCapture?.(e.pointerId);
    });

    btn.addEventListener("pointermove", (e) => {
      if (!dragging) return;
      const dx = e.clientX - startX;
      const dy = e.clientY - startY;
      if (Math.abs(dx) > 4 || Math.abs(dy) > 4) moved = true;
      if (!moved) return;
      this.applyLauncherPos(btn, { x: origX + dx, y: origY + dy });
    });

    btn.addEventListener("pointerup", () => {
      if (!dragging) return;
      dragging = false;
      if (moved) {
        const rect = btn.getBoundingClientRect();
        MRisu.state.launcherPos = { x: Math.round(rect.left), y: Math.round(rect.top) };
        MRisu.saveStatePatch({ launcherPos: MRisu.state.launcherPos });
      }
    });

    btn.addEventListener("click", (e) => {
      if (moved) {
        e.preventDefault();
        e.stopPropagation();
        moved = false;
        return;
      }
      this.openModal();
    });
  },

  openModal(tab) {
    if (tab) this.activeTab = tab;
    if (MRisu.runtime.activeCharacterId && !this.selectedToggleCharId) {
      this.selectedToggleCharId = MRisu.runtime.activeCharacterId;
    }
    this.modalRoot.hidden = false;
    this.renderModal();
  },

  closeModal() {
    if (this.modalRoot) {
      this.modalRoot.hidden = true;
      this.modalRoot.innerHTML = "";
    }
  },

  async renderModal() {
    if (!this.modalRoot || this.modalRoot.hidden) return;
    this.modalRoot.innerHTML = "";

    const tabs = [
      { id: "import", label: "가져오기 (.charx / .risum)" },
      { id: "toggles", label: "현재 캐릭터 토글" },
      { id: "manage", label: "모듈 & 에셋 관리" },
    ];

    const bodyEl = el("div", { class: "mrisu-body" });
    const dialog = el("div", { class: "mrisu-dialog", onClick: (e) => e.stopPropagation() }, [
      el("div", { class: "mrisu-header" }, [
        el("div", { class: "mrisu-title-wrap" }, [
          el("h2", { class: "mrisu-title", text: "Marinara Risu Module Bridge" }),
          el("span", { class: "mrisu-version", text: `v${MRisu.version}` }),
        ]),
        el("button", {
          class: "mrisu-close-btn",
          type: "button",
          "aria-label": "닫기",
          text: "×",
          onClick: () => this.closeModal(),
        }),
      ]),
      el(
        "div",
        { class: "mrisu-tabs" },
        tabs.map((t) =>
          el("button", {
            type: "button",
            class: `mrisu-tab-btn${this.activeTab === t.id ? " active" : ""}`,
            text: t.label,
            onClick: () => {
              this.activeTab = t.id;
              this.renderModal();
            },
          }),
        ),
      ),
      bodyEl,
    ]);

    const backdrop = el("div", { class: "mrisu-backdrop", onClick: () => this.closeModal() }, [dialog]);
    this.modalRoot.appendChild(backdrop);

    if (this.activeTab === "import") await this.renderImportTab(bodyEl);
    else if (this.activeTab === "toggles") await this.renderTogglesTab(bodyEl);
    else await this.renderManageTab(bodyEl);
  },

  async renderImportTab(body) {
    const statusEl = el("div", { class: "mrisu-status" });
    const progressWrap = el("div", { class: "mrisu-progress-wrap", hidden: true });
    const progressBar = el("div", { class: "mrisu-progress-bar" });
    progressWrap.appendChild(el("div", { class: "mrisu-progress" }, [progressBar]));
    progressWrap.appendChild(statusEl);

    const fileInput = el("input", {
      type: "file",
      accept: ".charx,.risum",
      style: "display:none",
    });

    const handleFile = async (file) => {
      if (!file) return;
      const lower = file.name.toLowerCase();
      statusEl.className = "mrisu-status";
      progressWrap.hidden = false;
      progressBar.style.width = "15%";
      statusEl.textContent = `${file.name} 분석 중...`;

      try {
        const buf = await file.arrayBuffer();
        if (lower.endsWith(".charx")) {
          const parsed = await MRisu.parseCharx(buf);
          this.parsedFile = { kind: "charx", data: parsed, fileName: file.name };
        } else if (lower.endsWith(".risum")) {
          const parsed = MRisu.parseRisum(new Uint8Array(buf));
          this.parsedFile = { kind: "risum", data: parsed, fileName: file.name };
        } else {
          throw new Error(".charx 또는 .risum 파일만 지원합니다.");
        }
        this.renderModal();
      } catch (err) {
        statusEl.className = "mrisu-status err";
        statusEl.textContent = `파싱 오류: ${err.message || err}`;
        progressBar.style.width = "0%";
      }
    };

    fileInput.addEventListener("change", () => {
      handleFile(fileInput.files && fileInput.files[0]);
    });

    const dropzone = el(
      "div",
      {
        class: "mrisu-dropzone",
        onClick: () => fileInput.click(),
      },
      [
        el("div", { class: "mrisu-dropzone-title", text: ".charx 또는 .risum 파일을 여기에 끌어다 놓거나 클릭하세요" }),
        el("div", { class: "mrisu-dropzone-sub", text: "캐릭터/로어북/프롬프트 정규식은 마리나라 정식 데이터로, 에셋·토글·HUD 렌더링은 확장 런타임에 연결됩니다." }),
      ],
    );
    dropzone.addEventListener("dragover", (e) => {
      e.preventDefault();
      dropzone.classList.add("dragover");
    });
    dropzone.addEventListener("dragleave", () => dropzone.classList.remove("dragover"));
    dropzone.addEventListener("drop", (e) => {
      e.preventDefault();
      dropzone.classList.remove("dragover");
      const file = e.dataTransfer && e.dataTransfer.files && e.dataTransfer.files[0];
      handleFile(file);
    });

    body.appendChild(fileInput);
    body.appendChild(dropzone);

    if (this.parsedFile && this.parsedFile.kind === "charx") {
      const d = this.parsedFile.data;
      const folderDummies = d.rawLoreEntries.filter(
        (e) => Array.isArray(e.keys) && e.keys.some((k) => String(k).includes("\uf000folder:")) && !String(e.content || "").trim(),
      ).length;
      const regexDisplay = d.regexes.filter((r) => String(r.type || "").toLowerCase() === "editdisplay").length;
      const regexOutput = d.regexes.filter((r) => String(r.type || "").toLowerCase() === "editoutput").length;
      const regexProcess = d.regexes.filter((r) => String(r.type || "").toLowerCase() === "editprocess").length;
      const toggleKeys = MRisu.getDefaultToggleValues(d.togglesSchema);

      const modeSelect = el("select", { class: "mrisu-select" }, [
        el("option", { value: "aux_assets_only", text: "에셋 전용 보조 모듈로 등록 (로어북·정규식·트리거 제외)" }),
        el("option", { value: "aux_module", text: "전체 보조 모듈로 등록 (여러 캐릭터에 탈부착 가능)" }),
        el("option", { value: "create", text: "새 캐릭터로 등록 + 모듈/에셋 연결" }),
        el("option", { value: "update", text: "기존 캐릭터 업데이트 + 모듈/에셋 갱신" }),
        el("option", { value: "attach", text: "기존 캐릭터에 모듈/에셋만 연결 (카드 미변경)" }),
      ]);
      modeSelect.value = d.isStandaloneModule ? "aux_module" : "create";

      const isAuxMode = (m) => m === "aux_module" || m === "aux_assets_only";
      const charxNsInput = el("input", {
        type: "text",
        class: "mrisu-input",
        value: d.moduleNamespace || "",
        placeholder: "예: CHAR_ASSET",
      });
      const charxKeepCss = el("input", { type: "checkbox" });
      charxKeepCss.checked = /<style\b/i.test(String(d.backgroundHTML || ""));
      const charxIncludeCmd = el("input", { type: "checkbox" });
      charxIncludeCmd.checked = true;
      const charxAssetOptsWrap = el("div", { class: "mrisu-toggle-list", hidden: modeSelect.value !== "aux_assets_only" }, [
        el("div", { class: "mrisu-field" }, [
          el("label", { class: "mrisu-label", text: "에셋 네임스페이스 (module_assetlist 연동)" }),
          charxNsInput,
        ]),
        el("label", { class: "mrisu-check-row" }, [
          el("span", { class: "mrisu-label", text: "에셋 카드 CSS 스타일 유지 (.asset-table 등)" }),
          charxKeepCss,
        ]),
        el("label", { class: "mrisu-check-row" }, [
          el("span", { class: "mrisu-label", text: "AI 에셋 출력 지시문 로어북 + ON/OFF 토글 자동 생성" }),
          charxIncludeCmd,
        ]),
      ]);

      const charSelectWrap = el("div", { class: "mrisu-field", hidden: modeSelect.value === "create" });
      const charSelect = el("select", { class: "mrisu-select" });
      const charLabelEl = el("label", {
        class: "mrisu-label",
        text: isAuxMode(modeSelect.value) ? "즉시 장착할 캐릭터 (선택 사항)" : "대상 마리나라 캐릭터",
      });
      charSelectWrap.appendChild(charLabelEl);
      charSelectWrap.appendChild(charSelect);

      let existingChars = [];
      let listError = null;
      try {
        existingChars = await MRisu.listMarinaraCharacters();
        if (d.isStandaloneModule) {
          charSelect.appendChild(el("option", { value: "", text: "(나중에 장착 — 모듈 라이브러리만 등록)" }));
        }
        if (existingChars.length > 0) {
          for (const c of existingChars) {
            charSelect.appendChild(el("option", { value: c.id, text: `${c.name} (${c.id.slice(0, 6)}…)` }));
          }
          if (!d.isStandaloneModule) {
            const matched = existingChars.find((c) => c.name.trim().toLowerCase() === d.name.trim().toLowerCase());
            if (matched) charSelect.value = matched.id;
          }
        } else if (!d.isStandaloneModule) {
          charSelect.appendChild(el("option", { value: "", text: "등록된 마리나라 캐릭터가 없습니다" }));
        }
      } catch (err) {
        listError = err;
        charSelect.appendChild(el("option", { value: "", text: "캐릭터 목록을 불러오지 못했습니다" }));
        statusEl.className = "mrisu-status err";
        statusEl.textContent = `캐릭터 목록 조회 실패: ${err.message || err}`;
      }

      modeSelect.addEventListener("change", () => {
        charSelectWrap.hidden = modeSelect.value === "create";
        charxAssetOptsWrap.hidden = modeSelect.value !== "aux_assets_only";
        charLabelEl.textContent =
          isAuxMode(modeSelect.value) ? "즉시 장착할 캐릭터 (선택 사항)" : "대상 마리나라 캐릭터";
        if (isAuxMode(modeSelect.value) && (!charSelect.firstChild || charSelect.firstChild.value !== "")) {
          charSelect.insertBefore(el("option", { value: "", text: "(나중에 장착 — 모듈 라이브러리만 등록)" }), charSelect.firstChild);
          charSelect.value = "";
        }
        if (listError && !charSelectWrap.hidden) {
          progressWrap.hidden = false;
        }
      });

      const runBtn = el("button", {
        type: "button",
        class: "mrisu-btn primary",
        text: "변환 및 가져오기 실행",
        onClick: async () => {
          if (this.busy) return;
          const mode = modeSelect.value;
          if ((mode === "update" || mode === "attach") && !charSelect.value) {
            progressWrap.hidden = false;
            statusEl.className = "mrisu-status err";
            statusEl.textContent = "대상 마리나라 캐릭터를 선택해 주세요.";
            return;
          }
          this.busy = true;
          runBtn.disabled = true;
          progressWrap.hidden = false;
          statusEl.className = "mrisu-status";
          try {
            if (isAuxMode(mode)) {
              const isAssetsOnly = mode === "aux_assets_only";
              const auxRec = await MRisu.registerAuxModule(
                {
                  kind: "charx",
                  data: d,
                  fileName: this.parsedFile.fileName,
                  assetsOnly: isAssetsOnly,
                  customNamespace: isAssetsOnly ? charxNsInput.value.trim() : "",
                  keepAssetCss: isAssetsOnly ? charxKeepCss.checked : true,
                  includeAssetCommandLore: isAssetsOnly ? charxIncludeCmd.checked : true,
                },
                (pct, msg) => {
                  progressBar.style.width = `${pct}%`;
                  statusEl.textContent = msg;
                },
              );
              if (charSelect.value) {
                const target = existingChars.find((c) => c.id === charSelect.value);
                await MRisu.attachAuxModuleToCharacter(charSelect.value, (target && target.name) || charSelect.value, auxRec.id, (pct, msg) => {
                  progressBar.style.width = `${pct}%`;
                  statusEl.textContent = msg;
                });
                this.selectedToggleCharId = charSelect.value;
                statusEl.className = "mrisu-status ok";
                statusEl.textContent = `${isAssetsOnly ? "에셋 전용 " : ""}보조 모듈 "${auxRec.name}" 등록 및 "${(target && target.name) || charSelect.value}" 장착 완료.`;
              } else {
                statusEl.className = "mrisu-status ok";
                statusEl.textContent = `${isAssetsOnly ? "에셋 전용 " : ""}보조 모듈 "${auxRec.name}"이 라이브러리에 등록되었습니다. '모듈 & 에셋 관리' 탭에서 원하는 캐릭터에 장착하세요.`;
              }
            } else {
              const opts = {};
              if (mode === "update") opts.updateCharacterId = charSelect.value;
              if (mode === "attach") opts.attachOnlyCharacterId = charSelect.value;

              const result = await MRisu.importCharxToMarinara(d, opts, (pct, msg) => {
                progressBar.style.width = `${pct}%`;
                statusEl.textContent = msg;
              });
              progressBar.style.width = "100%";
              statusEl.className = "mrisu-status ok";
              statusEl.textContent = `완료: "${result.name}" (${result.moduleRecord.assetCount}개 에셋 서버 저장됨). 모든 브라우저에서 바로 동기화됩니다.`;
              this.selectedToggleCharId = result.characterId;
            }
          } catch (err) {
            statusEl.className = "mrisu-status err";
            statusEl.textContent = `오류: ${err.message || err}`;
          } finally {
            this.busy = false;
            runBtn.disabled = false;
          }
        },
      });

      const card = el("div", { class: "mrisu-preview-card" }, [
        el("div", { class: "mrisu-preview-top" }, [
          d.avatarDataUrl
            ? el("img", { class: "mrisu-avatar-thumb", src: d.avatarDataUrl, alt: d.name })
            : null,
          el("div", { class: "mrisu-preview-meta" }, [
            el("h3", { class: "mrisu-preview-name", text: d.name }),
            el("div", { class: "mrisu-badges" }, [
              d.isStandaloneModule ? el("span", { class: "mrisu-badge ok", text: "독립 보조 모듈 (.module.charx)" }) : null,
              el("span", { class: "mrisu-badge ok", text: `에셋 ${d.assets.length}장 (${formatBytes(d.totalAssetBytes)})` }),
              el("span", {
                class: "mrisu-badge",
                text: `로어북 ${d.rawLoreEntries.length - folderDummies}개 (폴더 더미 ${folderDummies} 제외)`,
              }),
              el("span", { class: "mrisu-badge", text: `토글 ${Object.keys(toggleKeys).length}종` }),
              el("span", {
                class: "mrisu-badge warn",
                text: `정규식: display ${regexDisplay} / output ${regexOutput} / process ${regexProcess}`,
              }),
              d.triggers && d.triggers.some((t) => (t.effect || []).some((ef) => ef.type === "triggerlua"))
                ? el("span", { class: "mrisu-badge warn", text: "Lua 트리거 포함" })
                : null,
              d.backgroundHTML.trim() ? el("span", { class: "mrisu-badge", text: "backgroundHTML 포함" }) : null,
            ]),
          ]),
        ]),
        el("div", { class: "mrisu-field" }, [
          el("label", { class: "mrisu-label", text: "가져오기 모드" }),
          modeSelect,
        ]),
        charxAssetOptsWrap,
        charSelectWrap,
        el("div", { class: "mrisu-row" }, [
          runBtn,
          el("button", {
            type: "button",
            class: "mrisu-btn",
            text: "선택 취소",
            onClick: () => {
              this.parsedFile = null;
              this.renderModal();
            },
          }),
        ]),
      ]);
      body.appendChild(card);
    } else if (this.parsedFile && this.parsedFile.kind === "risum") {
      const r = this.parsedFile.data;
      const mod = r.module || {};
      const risumTotalBytes = (r.assets || []).reduce((sum, a) => sum + ((a && a.bytes && a.bytes.byteLength) || 0), 0);
      const preferAssetsOnly =
        (r.assets || []).length > 0 &&
        (/_asset$/i.test(String(mod.namespace || "")) || (r.assets || []).length >= 10);

      const risumModeSelect = el("select", { class: "mrisu-select" }, [
        el("option", { value: "aux_assets_only", text: "에셋 전용 보조 모듈로 등록 (기존 로어북·정규식·트리거 제외)" }),
        el("option", { value: "aux_full", text: "전체 보조 모듈로 등록 (로어북·정규식·토글·에셋 모두 포함)" }),
        el("option", { value: "overwrite_char", text: "기존 캐릭터에 단독 모듈 덮어쓰기 연결" }),
      ]);
      risumModeSelect.value = preferAssetsOnly ? "aux_assets_only" : "aux_full";

      const risumNsInput = el("input", {
        type: "text",
        class: "mrisu-input",
        value: String(mod.namespace || ""),
        placeholder: "예: CHAR_ASSET",
      });
      const risumKeepCss = el("input", { type: "checkbox" });
      risumKeepCss.checked = /<style\b/i.test(String(mod.backgroundEmbedding || ""));
      const risumIncludeCmd = el("input", { type: "checkbox" });
      risumIncludeCmd.checked = true;
      const risumAssetOptsWrap = el("div", { class: "mrisu-toggle-list", hidden: risumModeSelect.value !== "aux_assets_only" }, [
        el("div", { class: "mrisu-field" }, [
          el("label", { class: "mrisu-label", text: "에셋 네임스페이스 (module_assetlist 연동)" }),
          risumNsInput,
        ]),
        el("label", { class: "mrisu-check-row" }, [
          el("span", { class: "mrisu-label", text: "에셋 카드 CSS 스타일 유지 (.asset-table 등)" }),
          risumKeepCss,
        ]),
        el("label", { class: "mrisu-check-row" }, [
          el("span", { class: "mrisu-label", text: "AI 에셋 출력 지시문 로어북 + ON/OFF 토글 자동 생성" }),
          risumIncludeCmd,
        ]),
      ]);

      const charSelect = el("select", { class: "mrisu-select" });
      let existingChars = [];
      try {
        existingChars = await MRisu.listMarinaraCharacters();
        if (existingChars.length > 0) {
          for (const c of existingChars) {
            charSelect.appendChild(el("option", { value: c.id, text: `${c.name} (${c.id.slice(0, 6)}…)` }));
          }
        } else {
          charSelect.appendChild(el("option", { value: "", text: "등록된 마리나라 캐릭터가 없습니다" }));
        }
      } catch (err) {
        charSelect.appendChild(el("option", { value: "", text: "캐릭터 목록을 불러오지 못했습니다" }));
        progressWrap.hidden = false;
        statusEl.className = "mrisu-status err";
        statusEl.textContent = `캐릭터 목록 조회 실패: ${err.message || err}`;
      }

      charSelect.insertBefore(el("option", { value: "", text: "(나중에 장착 — 모듈 라이브러리만 등록)" }), charSelect.firstChild);
      charSelect.value = "";

      risumModeSelect.addEventListener("change", () => {
        risumAssetOptsWrap.hidden = risumModeSelect.value !== "aux_assets_only";
      });

      const runRisumBtn = el("button", {
        type: "button",
        class: "mrisu-btn primary",
        text: "모듈 등록 실행",
        onClick: async () => {
          if (this.busy) return;
          const mode = risumModeSelect.value;
          const cid = charSelect.value;
          if (mode === "overwrite_char" && !cid) {
            progressWrap.hidden = false;
            statusEl.className = "mrisu-status err";
            statusEl.textContent = "덮어쓰기 연결할 대상 마리나라 캐릭터를 선택해 주세요.";
            return;
          }
          this.busy = true;
          runRisumBtn.disabled = true;
          progressWrap.hidden = false;
          statusEl.className = "mrisu-status";
          try {
            if (mode === "overwrite_char") {
              const target = existingChars.find((c) => c.id === cid);
              await MRisu.attachRisumToCharacter(cid, (target && target.name) || cid, r, (pct, msg) => {
                progressBar.style.width = `${pct}%`;
                statusEl.textContent = msg;
              });
              statusEl.className = "mrisu-status ok";
              statusEl.textContent = "단독 .risum 모듈 연결 완료";
            } else {
              const isAssetsOnly = mode === "aux_assets_only";
              const auxRec = await MRisu.registerAuxModule(
                {
                  kind: "risum",
                  data: r,
                  fileName: this.parsedFile.fileName,
                  assetsOnly: isAssetsOnly,
                  customNamespace: isAssetsOnly ? risumNsInput.value.trim() : "",
                  keepAssetCss: isAssetsOnly ? risumKeepCss.checked : true,
                  includeAssetCommandLore: isAssetsOnly ? risumIncludeCmd.checked : true,
                },
                (pct, msg) => {
                  progressBar.style.width = `${pct}%`;
                  statusEl.textContent = msg;
                },
              );
              if (cid) {
                const target = existingChars.find((c) => c.id === cid);
                await MRisu.attachAuxModuleToCharacter(cid, (target && target.name) || cid, auxRec.id, (pct, msg) => {
                  progressBar.style.width = `${pct}%`;
                  statusEl.textContent = msg;
                });
                this.selectedToggleCharId = cid;
                statusEl.className = "mrisu-status ok";
                statusEl.textContent = `${isAssetsOnly ? "에셋 전용 " : ""}보조 모듈 "${auxRec.name}" 등록 및 "${(target && target.name) || cid}" 장착 완료`;
              } else {
                statusEl.className = "mrisu-status ok";
                statusEl.textContent = `${isAssetsOnly ? "에셋 전용 " : ""}보조 모듈 "${auxRec.name}" 등록 완료`;
              }
            }
          } catch (err) {
            statusEl.className = "mrisu-status err";
            statusEl.textContent = `오류: ${err.message || err}`;
          } finally {
            this.busy = false;
            runRisumBtn.disabled = false;
          }
        },
      });

      body.appendChild(
        el("div", { class: "mrisu-preview-card" }, [
          el("h3", { class: "mrisu-preview-name", text: mod.name || this.parsedFile.fileName }),
          el("div", { class: "mrisu-badges" }, [
            el("span", { class: "mrisu-badge ok", text: `에셋 ${r.assets.length}장 (${formatBytes(risumTotalBytes)})` }),
            mod.namespace ? el("span", { class: "mrisu-badge ok", text: `NS: ${mod.namespace}` }) : null,
            el("span", { class: "mrisu-badge", text: `로어북 ${(mod.lorebook || []).length}개` }),
            el("span", { class: "mrisu-badge", text: `정규식 ${(mod.regex || []).length}개` }),
          ]),
          el("div", { class: "mrisu-field" }, [el("label", { class: "mrisu-label", text: "가져오기 모드" }), risumModeSelect]),
          risumAssetOptsWrap,
          el("div", { class: "mrisu-field" }, [el("label", { class: "mrisu-label", text: "연결할 캐릭터 (선택)" }), charSelect]),
          el("div", { class: "mrisu-row" }, [
            runRisumBtn,
            el("button", {
              type: "button",
              class: "mrisu-btn",
              text: "선택 취소",
              onClick: () => {
                this.parsedFile = null;
                this.renderModal();
              },
            }),
          ]),
        ]),
      );
    }

    body.appendChild(progressWrap);
  },

  async renderTogglesTab(body) {
    const modules = await MRisu.AssetDB.listModules();
    if (modules.length === 0) {
      body.appendChild(
        el("div", {
          class: "mrisu-empty",
          text: "등록된 리스 모듈봇이 없습니다. 먼저 '가져오기' 탭에서 .charx 또는 .risum 파일을 등록해 주세요.",
        }),
      );
      return;
    }

    if (!this.selectedToggleCharId || !modules.some((m) => m.characterId === this.selectedToggleCharId)) {
      this.selectedToggleCharId =
        MRisu.runtime.activeCharacterId && modules.some((m) => m.characterId === MRisu.runtime.activeCharacterId)
          ? MRisu.runtime.activeCharacterId
          : modules[0].characterId;
    }

    const selectChar = el("select", { class: "mrisu-select" });
    for (const m of modules) {
      const isCurrent = m.characterId === MRisu.runtime.activeCharacterId;
      selectChar.appendChild(
        el("option", {
          value: m.characterId,
          text: `${m.characterName || m.moduleName}${isCurrent ? " (현재 채팅)" : ""}`,
        }),
      );
    }
    selectChar.value = this.selectedToggleCharId;
    selectChar.addEventListener("change", () => {
      this.selectedToggleCharId = selectChar.value;
      this.renderModal();
    });

    const activeBase = modules.find((m) => m.characterId === this.selectedToggleCharId);
    const activeMod = (await MRisu.getMergedModule(activeBase.characterId)) || activeBase;
    const metaEntry = MRisu.state.characters[activeMod.characterId] || {
      name: activeMod.characterName,
      toggles: {},
      customVars: {},
    };
    const currentValues = MRisu.getEffectiveVars(activeMod.characterId, activeMod);

    const statusNote = el("div", { class: "mrisu-status", text: "토글 변경 시 현재 채팅 메타데이터와 화면이 즉시 갱신됩니다." });

    const saveToggleValue = async (varName, val) => {
      if (!MRisu.state.characters[activeMod.characterId]) {
        MRisu.state.characters[activeMod.characterId] = { ...metaEntry, toggles: {}, customVars: {} };
      }
      if (!MRisu.state.characters[activeMod.characterId].toggles) {
        MRisu.state.characters[activeMod.characterId].toggles = {};
      }
      MRisu.state.characters[activeMod.characterId].toggles[varName] = String(val);
      await MRisu.saveStatePatch({ characters: { ...MRisu.state.characters } });
      await MRisu.runtime.onToggleChanged(activeMod.characterId);
      statusNote.className = "mrisu-status ok";
      statusNote.textContent = `저장됨: ${varName} = "${val}"`;
    };

    const saveCustomVar = async (varName, val) => {
      const k = String(varName || "").trim();
      if (!k) return;
      if (!MRisu.state.characters[activeMod.characterId]) {
        MRisu.state.characters[activeMod.characterId] = { ...metaEntry, toggles: {}, customVars: {} };
      }
      if (!MRisu.state.characters[activeMod.characterId].customVars) {
        MRisu.state.characters[activeMod.characterId].customVars = {};
      }
      if (val === null) delete MRisu.state.characters[activeMod.characterId].customVars[k];
      else MRisu.state.characters[activeMod.characterId].customVars[k] = String(val);
      await MRisu.saveStatePatch({ characters: { ...MRisu.state.characters } });
      await MRisu.runtime.onToggleChanged(activeMod.characterId);
      statusNote.className = "mrisu-status ok";
      statusNote.textContent = val === null ? `변수 삭제됨: ${k}` : `변수 저장됨: ${k} = "${val}"`;
    };

    body.appendChild(
      el("div", { class: "mrisu-field" }, [el("label", { class: "mrisu-label", text: "대상 모듈봇" }), selectChar]),
    );

    const schema = MRisu.sanitizeTogglesSchema(activeMod.togglesSchema);
    let currentContainer = body;
    for (const item of schema) {
      if (item.kind === "groupStart") {
        const list = el("div", { class: "mrisu-toggle-list" });
        const group = el("details", { class: "mrisu-toggle-group", open: true }, [
          el("summary", { text: item.label }),
          list,
        ]);
        body.appendChild(group);
        currentContainer = list;
        continue;
      }
      if (item.kind === "groupEnd") {
        currentContainer = body;
        continue;
      }
      if (item.kind === "divider") {
        if (item.label) {
          currentContainer.appendChild(el("div", { class: "mrisu-divider-label", text: item.label }));
        } else {
          currentContainer.appendChild(el("div", { class: "mrisu-divider" }));
        }
        continue;
      }
      if (item.kind === "caption") {
        currentContainer.appendChild(el("div", { class: "mrisu-caption", text: item.label }));
        continue;
      }
      if (item.kind === "select") {
        const sel = el("select", { class: "mrisu-select" });
        item.options.forEach((optLabel, idx) => {
          sel.appendChild(el("option", { value: String(idx), text: optLabel }));
        });
        sel.value = currentValues[item.varName] != null ? String(currentValues[item.varName]) : "0";
        sel.addEventListener("change", () => saveToggleValue(item.varName, sel.value));
        currentContainer.appendChild(
          el("div", { class: "mrisu-field" }, [el("label", { class: "mrisu-label", text: item.label }), sel]),
        );
      } else if (item.kind === "text") {
        const inp = el("input", {
          type: "text",
          class: "mrisu-input",
          value: currentValues[item.varName] != null ? String(currentValues[item.varName]) : "",
          placeholder: "비워두면 기본 설정 사용",
        });
        inp.addEventListener("change", () => saveToggleValue(item.varName, inp.value));
        currentContainer.appendChild(
          el("div", { class: "mrisu-field" }, [el("label", { class: "mrisu-label", text: item.label }), inp]),
        );
      } else if (item.kind === "check") {
        const cb = el("input", { type: "checkbox" });
        cb.checked = MRisu.isRisuTruthy(currentValues[item.varName]);
        cb.addEventListener("change", () => saveToggleValue(item.varName, cb.checked ? "1" : "0"));
        currentContainer.appendChild(
          el("label", { class: "mrisu-check-row" }, [el("span", { class: "mrisu-label", text: item.label }), cb]),
        );
      }
    }

    if (schema.length === 0) {
      body.appendChild(el("div", { class: "mrisu-empty", text: "정의된 토글이 없습니다. 아래 추가 글로벌/채팅 변수 설정을 사용할 수 있습니다." }));
    }

    // Extra global/custom variable overrides discovered from attached auxiliary module lorebooks
    const customVars = (MRisu.state.characters[activeMod.characterId] && MRisu.state.characters[activeMod.characterId].customVars) || {};
    const customList = el("div", { class: "mrisu-toggle-list" });
    const knownDefaults = activeMod.defaultVariables && typeof activeMod.defaultVariables === "object" ? activeMod.defaultVariables : {};
    const discoveredKeys = [];
    const seenKeys = new Set();
    for (const modId of MRisu.getAttachedModuleIds(activeMod.characterId)) {
      const aux = MRisu.state.auxModules && MRisu.state.auxModules[modId];
      if (!aux || !Array.isArray(aux.rawLoreEntries)) continue;
      for (const entry of aux.rawLoreEntries) {
        const content = String((entry && entry.content) || "");
        const varRe = /\{\{get(?:global)?var::([A-Za-z0-9_.\-$]+)\}\}/gi;
        let m;
        while ((m = varRe.exec(content)) !== null) {
          const k = m[1].trim();
          if (!k || k.startsWith("toggle_") || k.startsWith("mrisu_dyn_")) continue;
          if (Object.prototype.hasOwnProperty.call(knownDefaults, k) || seenKeys.has(k)) continue;
          seenKeys.add(k);
          discoveredKeys.push(k);
          if (discoveredKeys.length >= 12) break;
        }
        if (discoveredKeys.length >= 12) break;
      }
      if (discoveredKeys.length >= 12) break;
    }
    for (const k of discoveredKeys) {
      const inp = el("input", {
        type: "text",
        class: "mrisu-input",
        value: customVars[k] || "",
        placeholder: "비워두면 기본값 사용",
      });
      inp.addEventListener("change", () => saveCustomVar(k, inp.value.trim() || null));
      customList.appendChild(el("div", { class: "mrisu-field" }, [el("label", { class: "mrisu-label", text: k }), inp]));
    }
    for (const [k, v] of Object.entries(customVars)) {
      if (seenKeys.has(k)) continue;
      const valInp = el("input", { type: "text", class: "mrisu-input", value: String(v) });
      valInp.addEventListener("change", () => saveCustomVar(k, valInp.value));
      customList.appendChild(
        el("div", { class: "mrisu-var-grid" }, [
          el("span", { class: "mrisu-label", text: k }),
          valInp,
          el("button", {
            type: "button",
            class: "mrisu-btn danger",
            text: "삭제",
            onClick: async () => {
              await saveCustomVar(k, null);
              this.renderModal();
            },
          }),
        ]),
      );
    }
    const newKeyInp = el("input", { type: "text", class: "mrisu-input", placeholder: "변수명 (예: custom_var)" });
    const newValInp = el("input", { type: "text", class: "mrisu-input", placeholder: "값" });
    customList.appendChild(
      el("div", { class: "mrisu-var-grid" }, [
        newKeyInp,
        newValInp,
        el("button", {
          type: "button",
          class: "mrisu-btn primary",
          text: "추가",
          onClick: async () => {
            if (!newKeyInp.value.trim()) return;
            await saveCustomVar(newKeyInp.value.trim(), newValInp.value);
            this.renderModal();
          },
        }),
      ]),
    );
    body.appendChild(
      el("details", { class: "mrisu-toggle-group", open: discoveredKeys.length > 0 || Object.keys(customVars).length > 0 }, [
        el("summary", { text: "추가 글로벌/채팅 변수 설정" }),
        customList,
      ]),
    );

    body.appendChild(
      el("div", { class: "mrisu-row" }, [
        el("button", {
          type: "button",
          class: "mrisu-btn",
          text: "기본값 복원",
          onClick: async () => {
            const defs = MRisu.getDefaultToggleValues(schema);
            if (!MRisu.state.characters[activeMod.characterId]) {
              MRisu.state.characters[activeMod.characterId] = { ...metaEntry, toggles: {} };
            }
            MRisu.state.characters[activeMod.characterId].toggles = defs;
            await MRisu.saveStatePatch({ characters: { ...MRisu.state.characters } });
            await MRisu.runtime.onToggleChanged(activeMod.characterId);
            this.renderModal();
          },
        }),
      ]),
    );
    body.appendChild(statusNote);
  },

  async renderManageTab(body) {
    // 1) Auxiliary Module Library section
    const auxModules = Object.values((MRisu.state && MRisu.state.auxModules) || {}).sort(
      (a, b) => (b.updatedAt || 0) - (a.updatedAt || 0),
    );
    if (auxModules.length > 0) {
      let allChars = [];
      try {
        allChars = await MRisu.listMarinaraCharacters();
      } catch {}

      body.appendChild(el("div", { class: "mrisu-divider-label", text: `보조 모듈 라이브러리 (${auxModules.length})` }));
      for (const aux of auxModules) {
        const auxStatus = el("div", { class: "mrisu-status", hidden: true });
        const attachSel = el("select", { class: "mrisu-select" });
        if (allChars.length > 0) {
          for (const c of allChars) {
            attachSel.appendChild(el("option", { value: c.id, text: `${c.name} (${c.id.slice(0, 6)}…)` }));
          }
        } else {
          attachSel.appendChild(el("option", { value: "", text: "캐릭터 목록 없음" }));
        }

        const mountedRows = [];
        for (const cid of Object.keys(MRisu.state.characters || {})) {
          const ce = MRisu.state.characters[cid];
          if (ce && Array.isArray(ce.attachedModuleIds) && ce.attachedModuleIds.includes(aux.id)) {
            mountedRows.push(
              el("div", { class: "mrisu-aux-row" }, [
                el("span", { text: `장착됨: ${ce.name || ce.characterName || cid}` }),
                el("button", {
                  type: "button",
                  class: "mrisu-btn danger",
                  text: "해제",
                  onClick: async () => {
                    await MRisu.detachAuxModuleFromCharacter(cid, aux.id);
                    this.renderModal();
                  },
                }),
              ]),
            );
          }
        }

        body.appendChild(
          el("div", { class: "mrisu-module-item" }, [
            el("div", { class: "mrisu-module-head" }, [
              el("div", { class: "mrisu-module-name", text: aux.name }),
              el("span", { class: "mrisu-badge ok", text: `로어북 ${(aux.rawLoreEntries || []).length} / 정규식 ${(aux.regexes || []).length}` }),
            ]),
            el("div", { class: "mrisu-badges" }, [
              aux.assetsOnly ? el("span", { class: "mrisu-badge ok", text: "에셋 전용" }) : null,
              aux.assetCount > 0 ? el("span", { class: "mrisu-badge ok", text: `에셋 ${aux.assetCount}장` }) : null,
              aux.namespace ? el("span", { class: "mrisu-badge", text: `NS: ${aux.namespace}` }) : null,
              el("span", { class: "mrisu-badge", text: `토글 ${Object.keys(MRisu.getDefaultToggleValues(aux.togglesSchema || [])).length}종` }),
            ]),
            ...mountedRows,
            el("div", { class: "mrisu-var-grid" }, [
              attachSel,
              el("button", {
                type: "button",
                class: "mrisu-btn primary",
                text: "캐릭터에 장착",
                onClick: async () => {
                  const cid = attachSel.value;
                  if (!cid) return;
                  const target = allChars.find((c) => c.id === cid);
                  auxStatus.hidden = false;
                  auxStatus.className = "mrisu-status";
                  try {
                    await MRisu.attachAuxModuleToCharacter(cid, (target && target.name) || cid, aux.id, (_p, msg) => {
                      auxStatus.textContent = msg;
                    });
                    auxStatus.className = "mrisu-status ok";
                    this.renderModal();
                  } catch (err) {
                    auxStatus.className = "mrisu-status err";
                    auxStatus.textContent = `장착 오류: ${err.message || err}`;
                  }
                },
              }),
              el("button", {
                type: "button",
                class: "mrisu-btn danger",
                text: "모듈 삭제",
                onClick: async () => {
                  if (!confirm(`보조 모듈 "${aux.name}"과 장착된 모든 캐릭터의 연결 로어북/정규식을 삭제할까요?`)) return;
                  await MRisu.deleteAuxModule(aux.id);
                  this.renderModal();
                },
              }),
            ]),
            auxStatus,
          ]),
        );
      }
      body.appendChild(el("div", { class: "mrisu-divider-label", text: "캐릭터 모듈 & 에셋" }));
    }

    const modules = await MRisu.AssetDB.listModules();
    if (modules.length === 0) {
      if (auxModules.length === 0) {
        body.appendChild(el("div", { class: "mrisu-empty", text: "저장된 모듈 또는 에셋 캐시가 없습니다." }));
      }
      return;
    }

    for (const m of modules) {
      const sampleWrap = el("div");
      const statusWrap = el("div", { class: "mrisu-status", hidden: true });
      const isServer = m.storageBackend === "server-sprites";
      const hasLocal = await MRisu.AssetDB.hasLocalIdbAssets(m.characterId);

      const backendBadge = isServer
        ? el("span", { class: "mrisu-badge ok", text: "서버 동기화됨 (모든 브라우저)" })
        : hasLocal
          ? el("span", { class: "mrisu-badge warn", text: "로컬 브라우저 전용 (IndexedDB)" })
          : el("span", { class: "mrisu-badge warn", text: "원격 미동기화 (원본 브라우저에서 이전 필요)" });

      const actionButtons = [
        el("button", {
          type: "button",
          class: "mrisu-btn",
          text: "에셋 샘플 보기",
          onClick: async () => {
            if (sampleWrap.childNodes.length > 0) {
              sampleWrap.innerHTML = "";
              return;
            }
            const samples = await MRisu.AssetDB.getSampleAssets(m.characterId, 12);
            if (samples.length === 0) {
              statusWrap.hidden = false;
              statusWrap.className = "mrisu-status err";
              statusWrap.textContent = "표시할 에셋을 찾지 못했습니다. 원본 브라우저에서 '서버 저장소로 이전'을 실행해 주세요.";
              return;
            }
            const grid = el(
              "div",
              { class: "mrisu-sample-grid" },
              samples.map((s) =>
                el("div", { class: "mrisu-sample-card" }, [
                  el("img", { src: s.url, alt: s.name, loading: "lazy" }),
                  el("span", { text: s.name }),
                ]),
              ),
            );
            sampleWrap.appendChild(grid);
          },
        }),
      ];

      if (hasLocal) {
        const migrateBtn = el("button", {
          type: "button",
          class: "mrisu-btn primary",
          text: isServer ? "로컬 잔여 에셋 재동기화" : "서버 저장소로 이전",
          onClick: async () => {
            if (this.busy) return;
            this.busy = true;
            migrateBtn.disabled = true;
            statusWrap.hidden = false;
            statusWrap.className = "mrisu-status";
            try {
              await MRisu.migrateLocalCharacterToServer(m.characterId, (_pct, msg) => {
                statusWrap.textContent = msg;
              });
              statusWrap.className = "mrisu-status ok";
              statusWrap.textContent = "서버 이전 완료! 이제 다른 브라우저에서도 바로 동기화됩니다.";
              this.renderModal();
            } catch (err) {
              statusWrap.className = "mrisu-status err";
              statusWrap.textContent = `이전 오류: ${err.message || err}`;
              migrateBtn.disabled = false;
            } finally {
              this.busy = false;
            }
          },
        });
        actionButtons.push(migrateBtn);
      }

      actionButtons.push(
        el("button", {
          type: "button",
          class: "mrisu-btn danger",
          text: "모듈/에셋 삭제",
          onClick: async () => {
            if (!confirm(`"${m.characterName || m.characterId}"의 리스 모듈과 서버/로컬 에셋을 모두 삭제할까요? (마리나라 캐릭터 자체는 유지됩니다)`)) {
              return;
            }
            statusWrap.hidden = false;
            statusWrap.className = "mrisu-status";
            statusWrap.textContent = "모듈과 에셋을 삭제하는 중...";
            await MRisu.deleteCharacterModuleAndAssets(m.characterId, (done, total) => {
              statusWrap.textContent = `서버 에셋 삭제 중... (${done}/${total})`;
            });
            if (MRisu.runtime.activeCharacterId === m.characterId) {
              MRisu.runtime.activeCharacterId = null;
              MRisu.runtime.activeModule = null;
              MRisu.runtime.injectBackgroundCss(null, null);
              MRisu.runtime.clearAllRenderedViews();
              MRisu.runtime.notifyStatus();
            }
            this.renderModal();
          },
        }),
      );

      const item = el("div", { class: "mrisu-module-item" }, [
        el("div", { class: "mrisu-module-head" }, [
          el("div", { class: "mrisu-module-name", text: m.characterName || m.moduleName || m.characterId }),
          el("span", { class: "mrisu-badge ok", text: `${m.assetCount || 0}장 · ${formatBytes(m.totalBytes || 0)}` }),
        ]),
        el("div", { class: "mrisu-badges" }, [
          backendBadge,
          el("span", { class: "mrisu-badge", text: `ID: ${m.characterId}` }),
          el("span", { class: "mrisu-badge", text: `정규식 ${(m.regexes || []).length}개` }),
          m.backgroundHTML ? el("span", { class: "mrisu-badge", text: "CSS 주입 활성" }) : null,
        ]),
        el("div", { class: "mrisu-row" }, actionButtons),
        statusWrap,
        sampleWrap,
      ]);
      body.appendChild(item);
    }
  },
};

MRisu.boot = async function boot() {
  try {
    await MRisu.loadState();
    MRisu.ui.mount();
    MRisu.runtime.start();
    console.log(`[MRisu] Marinara Risu Module Bridge v${MRisu.version} ready.`);
  } catch (err) {
    console.error("[MRisu] Boot failed:", err);
  }
};
