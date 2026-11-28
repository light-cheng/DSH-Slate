window.__ModuleLoader__.load({
  id: "@lightcheng/dsh-slate",
  factory: (require) => {
    var module = { exports: {} };
    var exports = module.exports;
    const STYLE_CSS = "/* DSH-Slate 0.2.0 — right sidebar \"Projects\" tab (SPEC §4.1–§4.7). M3-owned.\n   Host 0.2.2-rc.5 names the state colours --dsw-alias-state-error-primary and\n   --dsw-alias-state-warn-primary; the SPEC names (-state-error / -state-warning) stay as\n   fallbacks.\n   Graphite only: DSH host tokens with grey fallbacks. No green, no blue (gate X5),\n   no forced mid-word breaks (X6), no progress bars (X7). Red / yellow only through\n   --dsw-alias-state-error / --dsw-alias-state-warning. */\n\n.slate-root {\n  box-sizing: border-box;\n  display: flex;\n  flex-direction: column;\n  height: 100%;\n  min-height: 0;\n  background: var(--dsw-alias-bg-layer-1, #ffffff);\n  color: var(--dsw-alias-label-primary, #1f1f1f);\n  font-family: var(--dsw-font-family, -apple-system, BlinkMacSystemFont, \"PingFang SC\", sans-serif);\n  font-size: 14px;\n  line-height: 1.45;\n  overflow-wrap: anywhere;\n  word-break: normal;\n}\n\n.slate-root *,\n.slate-root *::before,\n.slate-root *::after {\n  box-sizing: border-box;\n}\n\n.slate-root button {\n  font-family: inherit;\n}\n\n.slate-root :focus-visible {\n  outline: 2px solid var(--dsw-alias-border-l3, #9a9a9a);\n  outline-offset: -2px;\n}\n\n/* ---------------------------------------------------------------- header (32px) */\n\n.sl-head {\n  height: 32px;\n  flex: none;\n  padding: 0 10px 0 12px;\n  border-bottom: 1px solid var(--dsw-alias-border-l1, #ececec);\n  display: flex;\n  align-items: center;\n  justify-content: space-between;\n  gap: 8px;\n  min-width: 0;\n}\n\n.sl-seg {\n  display: inline-flex;\n  align-items: center;\n  flex: none;\n  padding: 2px;\n  border-radius: 7px;\n  background: var(--dsw-alias-bg-layer-2, #f5f5f5);\n  border: 1px solid var(--dsw-alias-border-l1, #ececec);\n}\n\n.sl-seg-btn {\n  border: 0;\n  background: transparent;\n  color: var(--dsw-alias-label-tertiary, #8a8a8a);\n  font-size: 12px;\n  line-height: 18px;\n  padding: 0 9px;\n  border-radius: 5px;\n  cursor: pointer;\n  white-space: nowrap;\n}\n\n.sl-seg-btn:hover {\n  color: var(--dsw-alias-label-secondary, #5c5c5c);\n}\n\n.sl-seg-btn[data-active=\"true\"] {\n  background: var(--dsw-alias-bg-layer-1, #ffffff);\n  color: var(--dsw-alias-label-primary, #1f1f1f);\n  font-weight: 500;\n  box-shadow: 0 1px 2px rgba(0, 0, 0, 0.08);\n}\n\n.sl-head-right {\n  display: inline-flex;\n  align-items: center;\n  gap: 4px;\n  min-width: 0;\n  font-size: 12px;\n  color: var(--dsw-alias-label-tertiary, #8a8a8a);\n}\n\n.sl-updated {\n  min-width: 0;\n  overflow: hidden;\n  text-overflow: ellipsis;\n  white-space: nowrap;\n}\n\n.sl-updated[data-error=\"true\"] {\n  color: var(--dsw-alias-state-error-primary, var(--dsw-alias-state-error, #d23c3c));\n}\n\n.sl-refresh-btn {\n  width: 22px;\n  height: 22px;\n  flex: none;\n  border: 0;\n  padding: 0;\n  background: transparent;\n  border-radius: 5px;\n  color: var(--dsw-alias-label-tertiary, #8a8a8a);\n  cursor: pointer;\n  display: grid;\n  place-items: center;\n}\n\n.sl-refresh-btn:hover {\n  background: var(--dsw-alias-bg-layer-2, #f5f5f5);\n  color: var(--dsw-alias-label-primary, #1f1f1f);\n}\n\n@keyframes sl-spin {\n  to {\n    transform: rotate(360deg);\n  }\n}\n\n.sl-refresh-btn[aria-busy=\"true\"] svg {\n  animation: sl-spin 0.7s linear infinite;\n}\n\n/* ---------------------------------------------------------------- body */\n\n.sl-body {\n  flex: 1;\n  min-height: 0;\n  overflow-x: hidden;\n  overflow-y: auto;\n  display: flex;\n  flex-direction: column;\n}\n\n.sl-view {\n  display: flex;\n  flex-direction: column;\n  min-width: 0;\n}\n\n.sl-empty {\n  padding: 18px 12px;\n  font-size: 12px;\n  color: var(--dsw-alias-label-tertiary, #8a8a8a);\n}\n\n/* ---------------------------------------------------------------- goal */\n\n.sl-goal-wrap {\n  padding: 8px 12px;\n  border-bottom: 1px solid var(--dsw-alias-border-l1, #ececec);\n}\n\n.sl-goal-row {\n  display: flex;\n  align-items: center;\n  gap: 6px;\n  min-width: 0;\n}\n\n.sl-goal-btn {\n  flex: 1;\n  min-width: 0;\n  border: 0;\n  background: transparent;\n  padding: 2px 0;\n  text-align: left;\n  cursor: text;\n  font-size: 14px;\n  font-weight: 500;\n  color: var(--dsw-alias-label-primary, #1f1f1f);\n  overflow: hidden;\n  text-overflow: ellipsis;\n  white-space: nowrap;\n}\n\n.sl-goal-btn[data-empty=\"true\"] {\n  color: var(--dsw-alias-label-tertiary, #8a8a8a);\n  font-weight: 400;\n}\n\n.sl-goal-more {\n  flex: none;\n  width: 24px;\n  height: 22px;\n  border: 0;\n  padding: 0;\n  background: transparent;\n  border-radius: 5px;\n  color: var(--dsw-alias-label-tertiary, #8a8a8a);\n  cursor: pointer;\n  line-height: 1;\n}\n\n.sl-goal-more:hover,\n.sl-goal-more[aria-expanded=\"true\"] {\n  background: var(--dsw-alias-bg-layer-2, #f5f5f5);\n  color: var(--dsw-alias-label-primary, #1f1f1f);\n}\n\n.sl-goal-editor {\n  display: flex;\n  flex-direction: column;\n  gap: 6px;\n}\n\n.sl-input,\n.sl-textarea {\n  width: 100%;\n  min-width: 0;\n  border: 1px solid var(--dsw-alias-border-l2, #dcdcdc);\n  border-radius: 7px;\n  background: var(--dsw-alias-bg-layer-2, #f5f5f5);\n  color: var(--dsw-alias-label-primary, #1f1f1f);\n  padding: 5px 8px;\n  font: inherit;\n  font-size: 13px;\n  outline: none;\n}\n\n.sl-textarea {\n  resize: vertical;\n  min-height: 72px;\n  line-height: 1.5;\n}\n\n.sl-input:focus,\n.sl-textarea:focus {\n  border-color: var(--dsw-alias-border-l3, #9a9a9a);\n}\n\n.sl-input::placeholder,\n.sl-textarea::placeholder {\n  color: var(--dsw-alias-label-tertiary, #8a8a8a);\n}\n\n.sl-goal-actions {\n  display: flex;\n  align-items: center;\n  flex-wrap: wrap;\n  gap: 6px;\n}\n\n.sl-criteria-list {\n  margin: 6px 0 2px;\n  padding: 0 0 0 18px;\n  font-size: 12px;\n  color: var(--dsw-alias-label-secondary, #5c5c5c);\n  display: flex;\n  flex-direction: column;\n  gap: 2px;\n}\n\n.sl-criteria-empty {\n  margin-top: 4px;\n  font-size: 12px;\n  color: var(--dsw-alias-label-tertiary, #8a8a8a);\n}\n\n.sl-inline-error {\n  margin-top: 4px;\n  font-size: 12px;\n  color: var(--dsw-alias-state-error-primary, var(--dsw-alias-state-error, #d23c3c));\n}\n\n/* ---------------------------------------------------------------- buttons */\n\n.sl-btn-sm {\n  border: 1px solid var(--dsw-alias-border-l2, #dcdcdc);\n  background: transparent;\n  color: var(--dsw-alias-label-secondary, #5c5c5c);\n  border-radius: 6px;\n  padding: 2px 9px;\n  font-size: 12px;\n  line-height: 18px;\n  cursor: pointer;\n  white-space: nowrap;\n  flex: none;\n}\n\n.sl-btn-sm:hover:not(:disabled) {\n  background: var(--dsw-alias-bg-layer-2, #f5f5f5);\n  color: var(--dsw-alias-label-primary, #1f1f1f);\n}\n\n.sl-btn-sm.is-primary {\n  background: var(--dsw-alias-button-primary-fill, var(--dsw-alias-label-primary, #1f1f1f));\n  border-color: transparent;\n  color: var(--dsw-alias-label-primary-foreground, var(--dsw-alias-bg-layer-1, #ffffff));\n}\n\n.sl-btn-sm.is-primary:hover:not(:disabled) {\n  background: var(--dsw-alias-button-primary-hover, var(--dsw-alias-button-primary-fill, var(--dsw-alias-label-primary, #1f1f1f)));\n  color: var(--dsw-alias-label-primary-foreground, var(--dsw-alias-bg-layer-1, #ffffff));\n}\n\n.sl-btn-sm:disabled {\n  opacity: 0.55;\n  cursor: default;\n}\n\n.sl-text-btn {\n  border: 0;\n  background: transparent;\n  padding: 0;\n  font-size: 12px;\n  color: var(--dsw-alias-label-secondary, #5c5c5c);\n  text-decoration: underline;\n  text-underline-offset: 2px;\n  cursor: pointer;\n  flex: none;\n  white-space: nowrap;\n}\n\n.sl-text-btn:hover:not(:disabled) {\n  color: var(--dsw-alias-label-primary, #1f1f1f);\n}\n\n/* ---------------------------------------------------------------- sections */\n\n.sl-sec {\n  border-bottom: 1px solid var(--dsw-alias-border-l1, #ececec);\n  min-width: 0;\n}\n\n.sl-sec:last-child {\n  border-bottom: 0;\n}\n\n.sl-sec-head {\n  width: 100%;\n  border: 0;\n  background: transparent;\n  padding: 8px 12px 4px;\n  display: flex;\n  align-items: center;\n  justify-content: space-between;\n  gap: 8px;\n  font-size: 12px;\n  font-weight: 500;\n  line-height: 18px;\n  color: var(--dsw-alias-label-tertiary, #8a8a8a);\n  text-align: left;\n}\n\n.sl-sec-head.is-toggle {\n  cursor: pointer;\n}\n\n.sl-sec-head.is-toggle:hover {\n  color: var(--dsw-alias-label-secondary, #5c5c5c);\n}\n\n.sl-chev {\n  font-size: 10px;\n}\n\n.sl-more-rows {\n  display: block;\n  width: 100%;\n  border: 0;\n  border-top: 1px solid var(--dsw-alias-border-l1, #ececec);\n  background: transparent;\n  padding: 7px 12px;\n  text-align: left;\n  font-size: 12px;\n  color: var(--dsw-alias-label-secondary, #5c5c5c);\n  cursor: pointer;\n}\n\n.sl-more-rows:hover {\n  color: var(--dsw-alias-label-primary, #1f1f1f);\n  background: var(--dsw-alias-bg-layer-2, #f5f5f5);\n}\n\n/* ---------------------------------------------------------------- session row (2 lines, 54px) */\n\n.sl-row-wrap {\n  position: relative;\n  border-top: 1px solid var(--dsw-alias-border-l1, #ececec);\n  border-left: 2px solid transparent;\n  min-width: 0;\n}\n\n.sl-sec-head + .sl-row-wrap {\n  border-top: 0;\n}\n\n.sl-row-wrap[data-attention=\"error\"] {\n  border-left-color: var(--dsw-alias-state-error-primary, var(--dsw-alias-state-error, #d23c3c));\n}\n\n.sl-row-wrap[data-attention=\"warning\"] {\n  border-left-color: var(--dsw-alias-state-warn-primary, var(--dsw-alias-state-warning, #c98a1b));\n}\n\n.sl-row {\n  height: 54px;\n  padding: 7px 12px 7px 10px;\n  display: flex;\n  flex-direction: column;\n  justify-content: center;\n  gap: 2px;\n  cursor: pointer;\n  min-width: 0;\n  overflow: hidden;\n}\n\n.sl-row:hover,\n.sl-row[aria-expanded=\"true\"] {\n  background: var(--dsw-alias-bg-layer-2, #f5f5f5);\n}\n\n.sl-line1 {\n  display: flex;\n  align-items: center;\n  gap: 6px;\n  height: 20px;\n  min-width: 0;\n}\n\n.sl-glyph {\n  width: 14px;\n  flex: none;\n  text-align: center;\n  font-size: 12px;\n  line-height: 1;\n  color: var(--dsw-alias-label-primary, #1f1f1f);\n}\n\n.sl-glyph[data-s=\"error\"],\n.sl-glyph[data-s=\"failing\"] {\n  color: var(--dsw-alias-state-error-primary, var(--dsw-alias-state-error, #d23c3c));\n}\n\n.sl-glyph[data-s=\"approval\"],\n.sl-glyph[data-s=\"question\"],\n.sl-glyph[data-s=\"interrupted\"] {\n  color: var(--dsw-alias-state-warn-primary, var(--dsw-alias-state-warning, #c98a1b));\n}\n\n.sl-glyph[data-s=\"done\"] {\n  color: var(--dsw-alias-label-tertiary, #8a8a8a);\n}\n\n.sl-glyph[data-s=\"idle\"] {\n  color: var(--dsw-alias-label-quaternary, var(--dsw-alias-label-dimmed, #b5b5b5));\n}\n\n.sl-proj-prefix {\n  flex: 0 1 auto;\n  max-width: 34%;\n  font-size: 12px;\n  color: var(--dsw-alias-label-tertiary, #8a8a8a);\n  overflow: hidden;\n  text-overflow: ellipsis;\n  white-space: nowrap;\n}\n\n.sl-title {\n  flex: 1 1 0;\n  min-width: 48px;\n  font-size: 14px;\n  line-height: 20px;\n  font-weight: 500;\n  color: var(--dsw-alias-label-primary, #1f1f1f);\n  overflow: hidden;\n  text-overflow: ellipsis;\n  white-space: nowrap;\n}\n\n.sl-branch {\n  flex: 0 1 auto;\n  max-width: 28%;\n  font-size: 12px;\n  color: var(--dsw-alias-label-tertiary, #8a8a8a);\n  overflow: hidden;\n  text-overflow: ellipsis;\n  white-space: nowrap;\n}\n\n.sl-ratio {\n  flex: none;\n  font-size: 12px;\n  font-weight: 500;\n  font-variant-numeric: tabular-nums;\n}\n\n.sl-ratio[data-tone=\"warning\"] {\n  color: var(--dsw-alias-state-warn-primary, var(--dsw-alias-state-warning, #c98a1b));\n}\n\n.sl-ratio[data-tone=\"error\"] {\n  color: var(--dsw-alias-state-error-primary, var(--dsw-alias-state-error, #d23c3c));\n}\n\n.sl-time {\n  flex: none;\n  font-size: 12px;\n  color: var(--dsw-alias-label-tertiary, #8a8a8a);\n  white-space: nowrap;\n}\n\n.sl-line2 {\n  height: 18px;\n  line-height: 18px;\n  padding-left: 20px;\n  padding-right: 22px;\n  font-size: 12px;\n  color: var(--dsw-alias-label-secondary, #5c5c5c);\n  overflow: hidden;\n  text-overflow: ellipsis;\n  white-space: nowrap;\n}\n\n.sl-line2[data-empty=\"true\"] {\n  color: var(--dsw-alias-label-tertiary, #8a8a8a);\n}\n\n/* ⋯ overflow button: visible on hover / keyboard focus */\n.sl-more-btn {\n  position: absolute;\n  right: 8px;\n  top: 28px;\n  width: 24px;\n  height: 20px;\n  border: 0;\n  padding: 0;\n  border-radius: 5px;\n  background: var(--dsw-alias-bg-layer-2, #f5f5f5);\n  color: var(--dsw-alias-label-secondary, #5c5c5c);\n  cursor: pointer;\n  line-height: 1;\n  opacity: 0;\n  transition: opacity 0.12s;\n}\n\n.sl-row-wrap:hover .sl-more-btn,\n.sl-row-wrap:focus-within .sl-more-btn,\n.sl-more-btn[aria-expanded=\"true\"] {\n  opacity: 1;\n}\n\n.sl-more-btn:hover {\n  background: var(--dsw-alias-bg-layer-3, #ebebeb);\n  color: var(--dsw-alias-label-primary, #1f1f1f);\n}\n\n.sl-menu {\n  position: absolute;\n  right: 8px;\n  top: 50px;\n  z-index: 40;\n  min-width: 128px;\n  max-width: calc(100% - 16px);\n  border: 1px solid var(--dsw-alias-border-l2, #dcdcdc);\n  border-radius: 8px;\n  background: var(--dsw-alias-bg-layer-1, #ffffff);\n  box-shadow: 0 6px 20px rgba(0, 0, 0, 0.12);\n  padding: 4px;\n  display: flex;\n  flex-direction: column;\n  gap: 2px;\n}\n\n.sl-menu-item {\n  border: 0;\n  background: transparent;\n  padding: 5px 8px;\n  border-radius: 5px;\n  text-align: left;\n  font-size: 12px;\n  color: var(--dsw-alias-label-primary, #1f1f1f);\n  cursor: pointer;\n  white-space: nowrap;\n}\n\n.sl-menu-item:hover:not(:disabled) {\n  background: var(--dsw-alias-bg-layer-2, #f5f5f5);\n}\n\n.sl-menu-item:disabled {\n  color: var(--dsw-alias-label-tertiary, #8a8a8a);\n  cursor: default;\n}\n\n.sl-row-notice {\n  padding: 0 12px 7px 30px;\n  font-size: 12px;\n  color: var(--dsw-alias-state-warn-primary, var(--dsw-alias-state-warning, #c98a1b));\n}\n\n/* ---------------------------------------------------------------- expanded detail (≤320px) */\n\n.sl-detail {\n  max-height: 320px;\n  overflow-y: auto;\n  overflow-x: hidden;\n  padding: 8px 12px 10px 30px;\n  background: var(--dsw-alias-bg-layer-2, #f5f5f5);\n  border-top: 1px solid var(--dsw-alias-border-l1, #ececec);\n  display: flex;\n  flex-direction: column;\n  gap: 10px;\n  font-size: 12px;\n  min-width: 0;\n}\n\n.sl-detail-block {\n  display: flex;\n  flex-direction: column;\n  gap: 4px;\n  min-width: 0;\n}\n\n.sl-detail-label {\n  font-size: 12px;\n  font-weight: 500;\n  color: var(--dsw-alias-label-tertiary, #8a8a8a);\n}\n\n.sl-detail-note {\n  font-size: 12px;\n  color: var(--dsw-alias-label-tertiary, #8a8a8a);\n}\n\n.sl-ev {\n  display: flex;\n  flex-direction: column;\n  min-width: 0;\n}\n\n.sl-ev-row {\n  display: flex;\n  align-items: baseline;\n  justify-content: space-between;\n  gap: 8px;\n  min-width: 0;\n}\n\n.sl-ev-text {\n  min-width: 0;\n  overflow: hidden;\n  text-overflow: ellipsis;\n  white-space: nowrap;\n  color: var(--dsw-alias-label-primary, #1f1f1f);\n}\n\n.sl-ev-text[data-s=\"failed\"] {\n  color: var(--dsw-alias-state-error-primary, var(--dsw-alias-state-error, #d23c3c));\n}\n\n.sl-ev-text[data-s=\"passed\"] .sl-ev-mark {\n  color: var(--dsw-alias-label-tertiary, #8a8a8a);\n}\n\n.sl-output {\n  display: flex;\n  flex-direction: column;\n  min-width: 0;\n}\n\n.sl-output-box {\n  margin: 4px 0 0;\n  max-height: 240px;\n  overflow: auto;\n  padding: 8px 10px;\n  border-radius: 7px;\n  background: var(--dsw-alias-bg-layer-1, #ffffff);\n  border: 1px solid var(--dsw-alias-border-l2, #dcdcdc);\n  font-family: \"SF Mono\", ui-monospace, Menlo, Consolas, monospace;\n  font-size: 11.5px;\n  line-height: 1.5;\n  color: var(--dsw-alias-label-secondary, #5c5c5c);\n  white-space: pre-wrap;\n  overflow-wrap: anywhere;\n}\n\n.sl-output-bar {\n  display: flex;\n  justify-content: flex-end;\n  align-items: baseline;\n  gap: 10px;\n  margin-top: 4px;\n  min-width: 0;\n}\n\n.sl-output-bar.is-left {\n  justify-content: flex-start;\n}\n\n.sl-output-trunc {\n  margin-right: auto;\n  min-width: 0;\n  overflow: hidden;\n  text-overflow: ellipsis;\n  white-space: nowrap;\n}\n\n.sl-path-list,\n.sl-plain-list {\n  margin: 0;\n  padding: 0;\n  list-style: none;\n  display: flex;\n  flex-direction: column;\n  gap: 2px;\n  color: var(--dsw-alias-label-secondary, #5c5c5c);\n  min-width: 0;\n}\n\n.sl-path-list li,\n.sl-plain-list li {\n  min-width: 0;\n  overflow: hidden;\n  text-overflow: ellipsis;\n  white-space: nowrap;\n}\n\n.sl-path-list li {\n  font-family: \"SF Mono\", ui-monospace, Menlo, Consolas, monospace;\n  font-size: 11.5px;\n}\n\n.sl-todo {\n  display: flex;\n  gap: 8px;\n}\n\n.sl-todo-status {\n  flex: none;\n  color: var(--dsw-alias-label-tertiary, #8a8a8a);\n}\n\n.sl-todo[data-status=\"in_progress\"] .sl-todo-status {\n  color: var(--dsw-alias-label-primary, #1f1f1f);\n}\n\n.sl-todo-text {\n  min-width: 0;\n  overflow: hidden;\n  text-overflow: ellipsis;\n  white-space: nowrap;\n}\n\n.sl-todo[data-status=\"completed\"] .sl-todo-text {\n  color: var(--dsw-alias-label-tertiary, #8a8a8a);\n}\n\n.sl-detail-actions {\n  display: flex;\n  align-items: center;\n  flex-wrap: wrap;\n  gap: 8px;\n  padding-top: 2px;\n}\n\n.sl-dispatch-box {\n  display: flex;\n  align-items: center;\n  gap: 6px;\n  min-width: 0;\n}\n\n/* ---------------------------------------------------------------- project background (Phase 2) */\n\n.sl-bg-body {\n  padding: 2px 12px 10px;\n  font-size: 12px;\n  line-height: 1.6;\n  color: var(--dsw-alias-label-secondary, #5c5c5c);\n  white-space: pre-line;\n}\n\n.sl-bg-src {\n  margin-top: 6px;\n  font-size: 12px;\n  color: var(--dsw-alias-label-tertiary, #8a8a8a);\n}\n\n/* ---------------------------------------------------------------- tab title */\n\n.sl-tab-title {\n  display: inline-flex;\n  align-items: center;\n  gap: 6px;\n  line-height: 1;\n}\n\n.sl-tab-icon {\n  width: 16px;\n  height: 16px;\n  flex: none;\n  display: block;\n  object-fit: contain;\n}\n\n.sl-tab-icon-dark {\n  display: none;\n}\n\nbody[data-ds-dark-theme] .sl-tab-icon-light {\n  display: none;\n}\n\nbody[data-ds-dark-theme] .sl-tab-icon-dark {\n  display: block;\n}\n\n/* ---------------------------------------------------------------- reduced motion */\n\n@media (prefers-reduced-motion: reduce) {\n  .sl-refresh-btn[aria-busy=\"true\"] svg {\n    animation: none;\n  }\n\n  .sl-more-btn {\n    transition: none;\n  }\n}\n";
    const ICON_DARK_DATA_URL = "data:image/png;base64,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";
    const ICON_LIGHT_DATA_URL = "data:image/png;base64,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";
    const SLATE_I18N = (() => {
      const zh = {"app.title":"项目","app.description":"本机各工作区的会话状态，按项目归并","workspace.fallbackName":"当前项目","common.tbd":"待定","shell.loading":"正在加载…","shell.empty":"暂时没有会话","shell.unavailable":"状态不可用","error.requestFailedHttp":"请求失败 ({endpoint}): HTTP {status}","error.requestFailed":"请求失败 ({endpoint})","task.status.verified":"已验收","task.status.failed":"验收未通过","task.status.awaitingAcceptance":"待验收","task.status.blocked":"阻塞中","task.status.planned":"待开始","task.status.inProgress":"进行中","export.title":"项目交付摘要","export.workspaceLabel":"工作区","export.updatedAtLabel":"更新时间","export.notUpdated":"尚未更新","export.section.goal":"项目目标","export.goalEmpty":"未设置","export.section.criteria":"验收标准","export.criteriaEmpty":"暂无验收标准","export.section.tasks":"任务与验收结果","export.tasksEmpty":"暂无任务记录","export.col.task":"任务","export.col.priority":"优先级","export.col.status":"状态","export.col.evidence":"验证记录","export.archivedTag":"已归档","export.evidence.verifiedWithCmd":"实测通过 [{command} · exit {exitCode}]","export.evidence.verifiedNoCmd":"实测通过","export.evidence.manualConfirmed":"人工确认","export.evidence.failedWithCmd":"未通过 [{command} · exit {exitCode}]","export.evidence.failedNoCmd":"未通过","export.evidence.awaiting":"待验收","export.evidence.running":"验收中","export.section.issues":"待修问题","export.issuesEmpty":"暂无问题记录","export.issuesOpenHeading":"未解决","export.issuesResolvedHeading":"已解决","export.issuesNoneOpen":"无未解决问题","export.issuesNoneResolved":"无已解决问题","sidebar.view.current":"当前项目","sidebar.view.all":"全部","sidebar.view.label":"视图","sidebar.updated":"更新于 {time}","sidebar.updatedFailed":"刷新失败","sidebar.refresh":"刷新","sidebar.time.justNow":"刚刚","sidebar.time.minutesAgo":"{n} 分钟前","sidebar.state.error":"报错","sidebar.state.approval":"待审批","sidebar.state.question":"待回答","sidebar.state.failing":"未通过","sidebar.state.interrupted":"中断","sidebar.state.running":"运行中","sidebar.state.done":"已完成","sidebar.state.idle":"空闲","sidebar.line2.approval":"待审批：{text}","sidebar.line2.question":"待回答：{text}","sidebar.line2.questionBare":"等待回答","sidebar.line2.error":"报错：{text}","sidebar.line2.interrupted":"上次运行未结束","sidebar.line2.milestone":"阶段：{text}","sidebar.goal.placeholder":"设定目标","sidebar.goal.edit":"编辑目标","sidebar.goal.inputLabel":"项目目标","sidebar.goal.criteria":"验收标准","sidebar.goal.criteriaToggle":"展开验收标准","sidebar.goal.criteriaHint":"每行一条，最多 10 条","sidebar.goal.criteriaEmpty":"还没有验收标准","sidebar.goal.save":"保存","sidebar.goal.saving":"正在保存…","sidebar.goal.cancel":"取消","sidebar.goal.clear":"清除目标","sidebar.goal.saveFailed":"保存失败：{message}","sidebar.goal.conflict":"已被其他窗口修改，请刷新后再试","sidebar.section.attention":"需介入 ({n})","sidebar.section.sessions":"会话 ({n})","sidebar.section.running":"运行中 ({n})","sidebar.section.recentDone":"近期完成 ({n})","sidebar.section.background":"项目背景 ({n})","sidebar.background.source":"来自 DSH-Mem0","sidebar.showEarlier.one":"显示更早的 {n} 个会话","sidebar.showEarlier.other":"显示更早的 {n} 个会话","sidebar.empty.all":"没有进行中的会话","sidebar.empty.current":"这个项目还没有会话","sidebar.empty.noProject":"当前会话还没有可显示的状态","sidebar.ratio.title":"上一轮结束时上下文已用 {n}%","sidebar.more":"更多操作","sidebar.menu.open":"打开会话","sidebar.menu.saveMemory":"存入记忆","sidebar.menu.savedMemory":"已存入","sidebar.detail.loading":"正在加载…","sidebar.detail.failed":"详情加载失败","sidebar.detail.retry":"重试","sidebar.detail.checks":"验证记录","sidebar.detail.viewOutput":"查看输出","sidebar.detail.outputLoading":"正在读取输出…","sidebar.detail.outputUnavailable":"输出已不可用","sidebar.detail.outputTruncated":"输出较长，只显示前 64 KiB","sidebar.detail.copy":"复制","sidebar.detail.copied":"已复制","sidebar.detail.collapse":"收起","sidebar.detail.changes.one":"改动 {n} 个文件 +{added} −{removed}","sidebar.detail.changes.other":"改动 {n} 个文件 +{added} −{removed}","sidebar.detail.todo":"待办","sidebar.detail.todo.completed":"已完成","sidebar.detail.todo.inProgress":"进行中","sidebar.detail.todo.pending":"未开始","sidebar.detail.folds":"阶段","sidebar.detail.empty":"暂时没有更多细节","sidebar.action.open":"打开会话","sidebar.action.fix":"新建会话修复","sidebar.action.dispatch":"派发到此会话…","sidebar.action.dispatchPlaceholder":"写一句要做的事","sidebar.action.dispatchSend":"派发","sidebar.action.dispatchCancel":"取消","sidebar.action.working":"正在发送…","sidebar.action.failed":"没有发出去：{message}","sidebar.nav.archived":"这个会话已归档，无法打开","sidebar.nav.missing":"这个会话已删除或不可用","sidebar.nav.failed":"没能打开这个会话","sidebar.project.unassigned":"未归属项目","sidebar.error.generic":"请稍后再试"};
      const en = {"app.title":"Projects","app.description":"Session status across your workspaces, grouped by project","workspace.fallbackName":"Current project","common.tbd":"TBD","shell.loading":"Loading…","shell.empty":"No sessions yet","shell.unavailable":"Status unavailable","error.requestFailedHttp":"Request failed ({endpoint}): HTTP {status}","error.requestFailed":"Request failed ({endpoint})","task.status.verified":"Verified","task.status.failed":"Verification failed","task.status.awaitingAcceptance":"Awaiting acceptance","task.status.blocked":"Blocked","task.status.planned":"Planned","task.status.inProgress":"In progress","export.title":"Project Delivery Summary","export.workspaceLabel":"Workspace","export.updatedAtLabel":"Updated","export.notUpdated":"Not yet updated","export.section.goal":"Project Goal","export.goalEmpty":"Not set","export.section.criteria":"Acceptance Criteria","export.criteriaEmpty":"No acceptance criteria recorded.","export.section.tasks":"Tasks & Checks","export.tasksEmpty":"No tasks recorded.","export.col.task":"Task","export.col.priority":"Priority","export.col.status":"Status","export.col.evidence":"Checks","export.archivedTag":"Archived","export.evidence.verifiedWithCmd":"Verified [{command} · exit {exitCode}]","export.evidence.verifiedNoCmd":"Verified","export.evidence.manualConfirmed":"Manually confirmed","export.evidence.failedWithCmd":"Failed [{command} · exit {exitCode}]","export.evidence.failedNoCmd":"Failed","export.evidence.awaiting":"Awaiting acceptance","export.evidence.running":"Running check","export.section.issues":"Issues","export.issuesEmpty":"No issues recorded.","export.issuesOpenHeading":"Open","export.issuesResolvedHeading":"Resolved","export.issuesNoneOpen":"No open issues.","export.issuesNoneResolved":"No resolved issues.","sidebar.view.current":"This project","sidebar.view.all":"All","sidebar.view.label":"View","sidebar.updated":"Updated {time}","sidebar.updatedFailed":"Refresh failed","sidebar.refresh":"Refresh","sidebar.time.justNow":"just now","sidebar.time.minutesAgo":"{n} min ago","sidebar.state.error":"Error","sidebar.state.approval":"Needs approval","sidebar.state.question":"Needs answer","sidebar.state.failing":"Failing","sidebar.state.interrupted":"Stopped","sidebar.state.running":"Running","sidebar.state.done":"Done","sidebar.state.idle":"Idle","sidebar.line2.approval":"Needs approval: {text}","sidebar.line2.question":"Needs answer: {text}","sidebar.line2.questionBare":"Waiting for an answer","sidebar.line2.error":"Error: {text}","sidebar.line2.interrupted":"Last run did not finish","sidebar.line2.milestone":"Phase: {text}","sidebar.goal.placeholder":"Set a goal","sidebar.goal.edit":"Edit goal","sidebar.goal.inputLabel":"Project goal","sidebar.goal.criteria":"Acceptance criteria","sidebar.goal.criteriaToggle":"Show acceptance criteria","sidebar.goal.criteriaHint":"One per line, up to 10","sidebar.goal.criteriaEmpty":"No acceptance criteria yet","sidebar.goal.save":"Save","sidebar.goal.saving":"Saving…","sidebar.goal.cancel":"Cancel","sidebar.goal.clear":"Clear goal","sidebar.goal.saveFailed":"Could not save: {message}","sidebar.goal.conflict":"Changed in another window. Refresh and try again","sidebar.section.attention":"Needs attention ({n})","sidebar.section.sessions":"Sessions ({n})","sidebar.section.running":"Running ({n})","sidebar.section.recentDone":"Recently done ({n})","sidebar.section.background":"Project background ({n})","sidebar.background.source":"From DSH-Mem0","sidebar.showEarlier.one":"Show {n} earlier session","sidebar.showEarlier.other":"Show {n} earlier sessions","sidebar.empty.all":"Nothing running","sidebar.empty.current":"No sessions in this project yet","sidebar.empty.noProject":"Nothing to show for this session yet","sidebar.ratio.title":"Context {n}% at last turn end","sidebar.more":"More actions","sidebar.menu.open":"Open session","sidebar.menu.saveMemory":"Save to memory","sidebar.menu.savedMemory":"Saved","sidebar.detail.loading":"Loading…","sidebar.detail.failed":"Could not load details","sidebar.detail.retry":"Retry","sidebar.detail.checks":"Checks","sidebar.detail.viewOutput":"View output","sidebar.detail.outputLoading":"Reading output…","sidebar.detail.outputUnavailable":"Output is no longer available","sidebar.detail.outputTruncated":"Long output, showing the first 64 KiB","sidebar.detail.copy":"Copy","sidebar.detail.copied":"Copied","sidebar.detail.collapse":"Hide","sidebar.detail.changes.one":"{n} file changed +{added} −{removed}","sidebar.detail.changes.other":"{n} files changed +{added} −{removed}","sidebar.detail.todo":"To-dos","sidebar.detail.todo.completed":"Done","sidebar.detail.todo.inProgress":"In progress","sidebar.detail.todo.pending":"Not started","sidebar.detail.folds":"Phases","sidebar.detail.empty":"No more details yet","sidebar.action.open":"Open session","sidebar.action.fix":"Fix in new session","sidebar.action.dispatch":"Send to this session…","sidebar.action.dispatchPlaceholder":"Describe the task in one line","sidebar.action.dispatchSend":"Send","sidebar.action.dispatchCancel":"Cancel","sidebar.action.working":"Sending…","sidebar.action.failed":"Not sent: {message}","sidebar.nav.archived":"This session is archived and cannot be opened","sidebar.nav.missing":"This session was deleted or is unavailable","sidebar.nav.failed":"Could not open this session","sidebar.project.unassigned":"No project","sidebar.error.generic":"Try again later"};
      const DICTIONARIES = { zh, en };

      /**
       * Normalize a BCP-47 / POSIX locale tag to `'zh'`, `'en'`, or `''` (when empty/missing).
       * Maps `zh`, `zh-CN`, `zh-TW`, `zh-Hans`, `zh-Hant`, `zh_CN`, etc. to `'zh'`,
       * and any other non-empty locale string to `'en'`.
       *
       * @param {unknown} raw
       * @returns {'zh' | 'en' | ''}
       */
      function normalizeLocale(raw) {
        if (typeof raw !== 'string') return '';
        const clean = raw.trim();
        if (!clean) return '';
        if (/^zh(?:[-_]|$)/i.test(clean)) return 'zh';
        return 'en';
      }

      /**
       * Resolve active UI locale strictly following priority:
       * `storedLocale -> hostLocale -> docLang -> navLang -> 'zh'`.
       *
       * @param {{ storedLocale?: string, hostLocale?: string, docLang?: string, navLang?: string }} [sources]
       * @returns {'zh' | 'en'}
       */
      function detectLocale(sources = {}) {
        const input = sources && typeof sources === 'object' ? sources : {};
        return (
          normalizeLocale(input.storedLocale) ||
          normalizeLocale(input.hostLocale) ||
          normalizeLocale(input.docLang) ||
          normalizeLocale(input.navLang) ||
          'zh'
        );
      }

      /**
       * Create a translator function `t(key, vars)` for the given locale.
       * Supports `{name}` placeholder interpolation and falls back from target locale -> `'en'` -> `key`.
       *
       * @param {string} [locale]
       * @returns {(key: string, vars?: Record<string, unknown>) => string}
       */
      function createTranslator(locale = 'zh') {
        const lang = normalizeLocale(locale) || 'zh';
        const primary = DICTIONARIES[lang] || en;

        return function t(key, vars) {
          const keyStr = String(key);
          const template = Object.prototype.hasOwnProperty.call(primary, keyStr)
            ? primary[keyStr]
            : Object.prototype.hasOwnProperty.call(en, keyStr)
              ? en[keyStr]
              : keyStr;

          if (!vars || typeof vars !== 'object') {
            return template;
          }

          return String(template).replace(/\{([a-zA-Z0-9_]+)\}/g, (match, name) => {
            if (!Object.prototype.hasOwnProperty.call(vars, name)) return match;
            const value = vars[name];
            return value === undefined || value === null ? '' : String(value);
          });
        };
      }
      return { zh, en, DICTIONARIES, normalizeLocale, detectLocale, createTranslator };
    })();
// ---- src/client.js
const React = require('react');
const h = React.createElement;
const { useEffect, useMemo, useState } = React;

const name = 'dsh-slate';
const inject = [
  'sidebarRightTabs',
  'sidebarRight',
  'slots',
  'layout',
  'uiWorkspace',
  'connection',
];

const TYPE_ID = 'dsh-slate';
const RPC_RELATIVE_PATH = 'api/dsh-slate/rpc';
const SSE_RELATIVE_PATH = 'api/dsh-slate/events';
const LOCALE_STORAGE_KEY = 'dsh-slate:locale';
const POLL_BACKOFF_STEPS = [3000, 6000, 12000];
const INITIAL_RIGHTBAR_WIDTH = 420;

let initialWidthApplied = false;

/**
 * Resolve a document-relative Slate API path (e.g. `api/dsh-slate/rpc`) against the
 * active deployment prefix so both root (`/`) and reverse-proxy subpaths (`/dsh/`,
 * `/dsh`, `/dsh/index.html`, `/dsh/session/abc`) resolve without losing the prefix.
 *
 * Resolution rules:
 * 1. If an explicit `<base href>` tag is present, resolve against `document.baseURI`
 *    (normalizing extensionless directory paths to end with `/`).
 * 2. Otherwise derive from `window.location.href` (falling back to `document.baseURI`):
 *    - Strip known DSH SPA session subroutes (`/session/<id>`, `/sessions/<id>`) while
 *      preserving any prefix before them (`/dsh/session/abc` -> `/dsh/`).
 *    - Strip trailing HTML/file names (`/dsh/index.html` -> `/dsh/`).
 *    - Treat extensionless paths without a trailing slash (`/dsh`) as a directory (`/dsh/`).
 *
 * @param {string} relativePath
 * @param {{ baseUrl?: string, hasBaseTag?: boolean }} [env]
 * @returns {string}
 */
function resolveApiUrl(relativePath, env) {
  const cleanRel = String(relativePath || '').replace(/^\/+/, '');
  const hasExplicitBase =
    typeof env?.hasBaseTag === 'boolean'
      ? env.hasBaseTag
      : Boolean(
          typeof document !== 'undefined' &&
            typeof document.querySelector === 'function' &&
            document.querySelector('base[href]')
        );

  const rawBase =
    (typeof env?.baseUrl === 'string' && env.baseUrl) ||
    (hasExplicitBase && typeof document !== 'undefined' && document.baseURI) ||
    (typeof window !== 'undefined' && window.location && window.location.href) ||
    (typeof location !== 'undefined' && location.href) ||
    (typeof document !== 'undefined' && document.baseURI) ||
    '';

  if (!rawBase) {
    return `/${cleanRel}`;
  }

  let base;
  try {
    base = new URL(rawBase);
  } catch {
    return `/${cleanRel}`;
  }

  base.search = '';
  base.hash = '';

  if (hasExplicitBase) {
    if (!base.pathname.endsWith('/')) {
      const lastSeg = base.pathname.split('/').pop() || '';
      if (!lastSeg.includes('.')) {
        base.pathname = `${base.pathname}/`;
      }
    }
    return new URL(cleanRel, base).toString();
  }

  let pathname = base.pathname || '/';
  const spaSessionRoute = /\/(?:session|sessions)\/.+$/i;
  if (spaSessionRoute.test(pathname)) {
    pathname = pathname.replace(spaSessionRoute, '/');
  } else if (!pathname.endsWith('/')) {
    const lastSeg = pathname.split('/').pop() || '';
    if (/\.[^./]+$/.test(lastSeg)) {
      pathname = pathname.slice(0, pathname.lastIndexOf('/') + 1) || '/';
    } else {
      pathname = `${pathname}/`;
    }
  }

  base.pathname = pathname.endsWith('/') ? pathname : `${pathname}/`;
  return new URL(cleanRel, base).toString();
}

function isLiveHostOrigin(loc) {
  const proto = typeof loc?.protocol === 'string' ? loc.protocol.toLowerCase() : '';
  return proto === 'http:' || proto === 'https:' || proto === 'dsh-app:';
}

function readStoredLocale() {
  try {
    if (typeof localStorage !== 'undefined' && typeof localStorage.getItem === 'function') {
      return localStorage.getItem(LOCALE_STORAGE_KEY) || '';
    }
  } catch {
    // Ignore storage access restrictions.
  }
  return '';
}


function randomClientId() {
  try {
    if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') return crypto.randomUUID();
  } catch {
    // Fall through.
  }
  return `c-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
}

/**
 * Module-level snapshot feed (SPEC §5.1): one SSE connection per Client window,
 * shared by the sidebar tab and (M4) the Composer Dock. While SSE is healthy the
 * Client never polls; on disconnect it polls `getSnapshot` with 3s → 6s → 12s
 * backoff and pauses while the page is hidden.
 *
 * State: `{ snapshot: object | null, status: 'idle' | 'connecting' | 'live' | 'degraded', failures: number }`.
 * `failures` counts consecutive failed snapshot fetches (M4: 2 → "status unavailable").
 *
 * @param {{ callRpc: (endpoint: string, payload?: object) => Promise<any>, isLiveHttp: boolean }} deps
 */
function createSnapshotFeed({ callRpc, isLiveHttp }) {
  const clientId = randomClientId();
  const listeners = new Set();
  let state = { snapshot: null, status: 'idle', failures: 0 };
  let source = null;
  let sseHealthy = false;
  let pollTimer = null;
  let backoffIndex = 0;
  let inFlight = false;
  let started = false;

  const canUseSse = () => Boolean(isLiveHttp && typeof EventSource !== 'undefined');
  const isHidden = () => typeof document !== 'undefined' && Boolean(document.hidden);

  const emit = (patch) => {
    state = { ...state, ...patch };
    for (const fn of [...listeners]) {
      try {
        fn();
      } catch {
        // Isolate subscriber errors.
      }
    }
  };

  const acceptSnapshot = (next) => {
    if (!next || typeof next !== 'object') return;
    const prev = state.snapshot;
    if (prev && prev.revision === next.revision && prev.reconciledAt === next.reconciledAt) {
      if (state.failures !== 0) emit({ failures: 0 });
      return;
    }
    emit({ snapshot: next, failures: 0 });
  };

  const clearPollTimer = () => {
    if (pollTimer !== null) {
      clearTimeout(pollTimer);
      pollTimer = null;
    }
  };

  const pollOnce = async () => {
    if (inFlight) return false;
    inFlight = true;
    try {
      acceptSnapshot(await callRpc('getSnapshot', {}));
      return true;
    } catch {
      emit({ failures: state.failures + 1 });
      return false;
    } finally {
      inFlight = false;
    }
  };

  const closeSource = () => {
    if (!source) return;
    try {
      source.close();
    } catch {
      // Ignore close errors.
    }
    source = null;
  };

  const schedulePoll = () => {
    clearPollTimer();
    if (!started || sseHealthy || isHidden()) return;
    const delay = POLL_BACKOFF_STEPS[Math.min(backoffIndex, POLL_BACKOFF_STEPS.length - 1)];
    pollTimer = setTimeout(async () => {
      pollTimer = null;
      if (!started || sseHealthy || isHidden()) return;
      const ok = await pollOnce();
      if (!started || sseHealthy) return;
      if (ok && canUseSse() && (!source || source.readyState === 2)) openSource();
      backoffIndex = Math.min(backoffIndex + 1, POLL_BACKOFF_STEPS.length - 1);
      schedulePoll();
    }, delay);
  };

  const enterDegraded = () => {
    sseHealthy = false;
    if (state.status !== 'degraded') {
      backoffIndex = 0;
      emit({ status: 'degraded' });
    }
    if (pollTimer === null) schedulePoll();
  };

  function openSource() {
    if (!started || !canUseSse()) return;
    closeSource();
    const qs = new URLSearchParams({ clientId });
    const es = new EventSource(`${resolveApiUrl(SSE_RELATIVE_PATH)}?${qs.toString()}`);
    source = es;
    if (state.status !== 'live') emit({ status: 'connecting' });
    const markHealthy = () => {
      if (source !== es) return;
      sseHealthy = true;
      backoffIndex = 0;
      clearPollTimer();
      if (state.status !== 'live') emit({ status: 'live' });
    };
    es.addEventListener('open', markHealthy);
    es.addEventListener('snapshot', (event) => {
      if (source !== es) return;
      markHealthy();
      try {
        acceptSnapshot(JSON.parse(event.data));
      } catch {
        // Ignore malformed payloads.
      }
    });
    es.addEventListener('error', () => {
      if (source !== es) return;
      if (es.readyState === 1) return;
      enterDegraded();
    });
  }

  const onVisibility = () => {
    if (!started) return;
    if (isHidden()) {
      clearPollTimer();
      return;
    }
    if (!sseHealthy) {
      void pollOnce().then((ok) => {
        if (!started || sseHealthy) return;
        if (ok && canUseSse() && (!source || source.readyState === 2)) openSource();
        schedulePoll();
      });
    }
  };

  const start = () => {
    if (started) return;
    started = true;
    if (typeof document !== 'undefined' && typeof document.addEventListener === 'function') {
      document.addEventListener('visibilitychange', onVisibility);
    }
    if (canUseSse()) {
      openSource();
    } else if (isLiveHttp) {
      void pollOnce();
      enterDegraded();
    }
  };

  const stop = () => {
    if (!started) return;
    started = false;
    sseHealthy = false;
    clearPollTimer();
    closeSource();
    if (typeof document !== 'undefined' && typeof document.removeEventListener === 'function') {
      document.removeEventListener('visibilitychange', onVisibility);
    }
    emit({ status: 'idle' });
  };

  return {
    clientId,
    getState: () => state,
    /** Subscribe to state changes; the first subscriber opens the stream, the last closes it. */
    subscribe(listener) {
      listeners.add(listener);
      start();
      return () => {
        listeners.delete(listener);
        if (listeners.size === 0) stop();
      };
    },
    /** One-off fetch (e.g. refresh button) without touching SSE. */
    refreshNow: () => pollOnce(),
  };
}

function useFeedState(feed) {
  const [state, setState] = useState(() => feed.getState());
  useEffect(() => {
    const sync = () => setState(feed.getState());
    const unsubscribe = feed.subscribe(sync);
    sync();
    return unsubscribe;
  }, [feed]);
  return state;
}

/**
 * "Projects" tab (M3, SPEC §4.2–§4.7). The body lives in `src/ui/sidebar.js`
 * (`SlateSidebar`); this wrapper keeps the M1 props contract and the first-open width
 * request (never overriding a width the user dragged).
 */
function App(props) {
  const { useTabInfo, feed, requestWidth, getLocale, subscribeLocale } = props;
  const { sidebar, panel, tab } = useTabInfo();
  const [locale, setLocaleState] = useState(() => (getLocale ? getLocale() : 'zh'));

  useEffect(() => {
    if (!subscribeLocale || !getLocale) return undefined;
    setLocaleState(getLocale());
    return subscribeLocale((next) => setLocaleState(next));
  }, [getLocale, subscribeLocale]);

  const t = useMemo(() => SLATE_I18N.createTranslator(locale), [locale]);
  const feedState = useFeedState(feed);

  useEffect(() => {
    if (
      !tab.visible ||
      !sidebar.expanded ||
      sidebar.fullscreen ||
      panel.isFloating ||
      panel.isSoleDockedPane === false
    ) {
      return undefined;
    }
    return requestWidth(INITIAL_RIGHTBAR_WIDTH);
  }, [tab.visible, sidebar.expanded, sidebar.fullscreen, panel.isFloating, panel.isSoleDockedPane, requestWidth]);

  return h(SlateSidebar, {
    t,
    locale,
    feed,
    feedState,
    callRpc: props.callRpc,
    openSession: props.openSession,
    sessionId: props.sessionId,
    useSessions: props.useSessions,
    useWorkspaces: props.useWorkspaces,
  });
}

function TabTitle({ getLocale, subscribeLocale }) {
  const [locale, setLocaleState] = useState(() => (getLocale ? getLocale() : 'zh'));
  useEffect(() => {
    if (!subscribeLocale || !getLocale) return undefined;
    setLocaleState(getLocale());
    return subscribeLocale((next) => setLocaleState(next));
  }, [getLocale, subscribeLocale]);

  const title = useMemo(() => SLATE_I18N.createTranslator(locale)('app.title'), [locale]);
  const icons = [
    ['light', typeof ICON_LIGHT_DATA_URL === 'string' ? ICON_LIGHT_DATA_URL : ''],
    ['dark', typeof ICON_DARK_DATA_URL === 'string' ? ICON_DARK_DATA_URL : ''],
  ];

  return h(
    'span',
    { className: 'sl-tab-title' },
    icons.map(([variant, src]) =>
      src
        ? h('img', {
            key: variant,
            className: `sl-tab-icon sl-tab-icon-${variant}`,
            src,
            alt: '',
            'aria-hidden': 'true',
            width: 16,
            height: 16,
          })
        : null
    ),
    h('span', null, title)
  );
}


function apply(ctx) {
  ctx.effect(() => {
    const style = document.createElement('style');
    style.dataset.dshSlateStyles = 'true';
    style.textContent = typeof STYLE_CSS === 'string' ? STYLE_CSS : '';
    document.head.appendChild(style);
    return () => style.remove();
  }, 'dsh-slate: sidebar styles');

  // Locale: localStorage -> host ctx.locale -> <html lang> -> navigator.language -> 'zh'
  let hostLocale = ctx.get?.('locale')?.getSnapshot?.()?.active || '';
  const storedLocale = readStoredLocale();

  const computeEffectiveLocale = () =>
    SLATE_I18N.detectLocale({
      storedLocale,
      hostLocale,
      docLang: typeof document !== 'undefined' ? document.documentElement?.lang || '' : '',
      navLang: typeof navigator !== 'undefined' ? navigator.language || '' : '',
    });

  let currentLocale = computeEffectiveLocale();
  const localeListeners = new Set();

  const notifyLocaleChange = () => {
    const next = computeEffectiveLocale();
    if (next === currentLocale) return;
    currentLocale = next;
    for (const fn of [...localeListeners]) {
      try {
        fn(currentLocale);
      } catch {
        // Isolate subscriber errors.
      }
    }
  };

  const getLocale = () => currentLocale;
  const subscribeLocale = (listener) => {
    localeListeners.add(listener);
    return () => {
      localeListeners.delete(listener);
    };
  };

  if (typeof ctx.inject === 'function') {
    ctx.inject(['locale'], (locCtx) => {
      const syncHostLocale = () => {
        const nextHost = locCtx.locale?.getSnapshot?.()?.active || '';
        if (nextHost === hostLocale) return;
        hostLocale = nextHost;
        notifyLocaleChange();
      };
      syncHostLocale();
      if (typeof locCtx.effect === 'function' && typeof locCtx.locale?.subscribe === 'function') {
        locCtx.effect(() => locCtx.locale.subscribe(syncHostLocale), 'dsh-slate: locale sync');
      }
    });
  }

  // Cross-session navigation that keeps the Slate tab open in the target session (FR-12).
  let pendingNav = null;
  let retryTimer = null;

  const stopRetryTimer = () => {
    if (retryTimer !== null) {
      clearInterval(retryTimer);
      retryTimer = null;
    }
  };

  const reconcileNavigation = () => {
    if (!pendingNav) return;
    if (Date.now() > pendingNav.deadline) {
      pendingNav = null;
      stopRetryTimer();
      return;
    }
    const targetId = pendingNav.sessionId;
    const mountedId = ctx.sidebarRight?.mounted?.getSnapshot?.();
    if (mountedId !== targetId) return;

    const tabs = ctx.sidebarRight?.tabsIn?.(targetId) || [];
    const hasSlateTab = tabs.some((t) => t.kind === TYPE_ID);
    if (!pendingNav.calledOnMounted) {
      pendingNav.calledOnMounted = true;
      ctx.sidebarRight?.openTabIn?.(targetId, TYPE_ID);
      return;
    }
    if (!hasSlateTab) {
      ctx.sidebarRight?.openTabIn?.(targetId, TYPE_ID);
      return;
    }
    if (!pendingNav.confirmedWithTabs) {
      pendingNav.confirmedWithTabs = true;
      ctx.sidebarRight?.openTabIn?.(targetId, TYPE_ID);
      return;
    }
    pendingNav = null;
    stopRetryTimer();
  };

  ctx.effect(() => {
    const unsubMounted = ctx.sidebarRight?.mounted?.subscribe?.(reconcileNavigation);
    const unsubTabs = ctx.sidebarRight?.openTabs?.subscribe?.(reconcileNavigation);
    return () => {
      pendingNav = null;
      stopRetryTimer();
      unsubMounted?.();
      unsubTabs?.();
    };
  }, 'dsh-slate: cross-session sidebar persistence');

  const isLiveHttp = isLiveHostOrigin(typeof location !== 'undefined' ? location : null);

  const callRpc = async (endpoint, payload) => {
    const t = SLATE_I18N.createTranslator(getLocale());
    const response = await fetch(resolveApiUrl(RPC_RELATIVE_PATH), {
      method: 'POST',
      credentials: 'same-origin',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ endpoint, payload }),
    });
    if (!response.ok) {
      const err = new Error(t('error.requestFailedHttp', { endpoint, status: response.status }));
      err.httpStatus = response.status;
      throw err;
    }
    const res = await response.json();
    if (!res || !res.ok) {
      const err = new Error(res?.error?.message || t('error.requestFailed', { endpoint }));
      if (res?.error?.code) err.code = res.error.code;
      throw err;
    }
    return res.value;
  };

  const openSession = (targetSessionId) => {
    if (!targetSessionId) return;
    pendingNav = {
      sessionId: targetSessionId,
      deadline: Date.now() + 8000,
      calledOnMounted: false,
      confirmedWithTabs: false,
    };
    try {
      ctx.uiWorkspace.openSession(targetSessionId);
    } catch {
      pendingNav = null;
      stopRetryTimer();
      return;
    }
    reconcileNavigation();
    stopRetryTimer();
    retryTimer = setInterval(reconcileNavigation, 60);
  };

  // First-open width request only; never overrides a width the user dragged.
  const requestWidth = (width) => {
    if (typeof ctx.layout?.requestRightbarWidth === 'function') {
      const handle = ctx.layout.requestRightbarWidth(width);
      return () => handle?.dispose?.();
    }
    if (!initialWidthApplied) {
      initialWidthApplied = true;
      ctx.layout?.panels?.setRightbar?.(width);
    }
    return undefined;
  };

  const feed = createSnapshotFeed({ callRpc, isLiveHttp });

  ctx.effect(
    () =>
      ctx.sidebarRightTabs.register({
        id: TYPE_ID,
        kind: TYPE_ID,
        title: () => SLATE_I18N.createTranslator(getLocale())('app.title'),
        keepMounted: true,
        guide: [
          {
            id: 'overview',
            order: 10,
            title: () => SLATE_I18N.createTranslator(getLocale())('app.title'),
            description: () => SLATE_I18N.createTranslator(getLocale())('app.description'),
          },
        ],
      }),
    'dsh-slate: sidebarRightTab registration'
  );

  ctx.effect(
    () =>
      ctx.slots.inject('sidebar.right.pane.tab', () =>
        ctx.slots.register(
          {
            name: 'sidebar.right.pane.tab',
            key: TYPE_ID,
            inject: () => ({
              feed,
              callRpc,
              openSession,
              requestWidth,
              isLiveHttp,
              getLocale,
              subscribeLocale,
            }),
          },
          App
        )
      ),
    'dsh-slate: sidebar right pane tab body'
  );

  ctx.effect(
    () =>
      ctx.slots.inject('sidebar.right.pane.tab.title', () =>
        ctx.slots.register(
          {
            name: 'sidebar.right.pane.tab.title',
            key: TYPE_ID,
            inject: () => ({
              getLocale,
              subscribeLocale,
            }),
          },
          TabTitle
        )
      ),
    'dsh-slate: sidebar right pane tab title'
  );
}

module.exports = { name, inject, apply };

// ---- src/ui/model.js
// DSH-Slate sidebar view model (SPEC §4.2–§4.7). Pure functions only: no DOM, no React,
// no host access. Imported by unit tests as ESM and concatenated into lib/client.js by
// scripts/build.mjs (ESM syntax stripped). Every top-level name starts with `sb` or `SB_`
// so it cannot collide with other concatenated client sources.
const SB_STATES = ['error', 'approval', 'question', 'failing', 'interrupted', 'running', 'done', 'idle'];
const SB_ATTENTION = new Set(['error', 'approval', 'question', 'failing', 'interrupted']);
const SB_GLYPHS = {
  running: '◐',
  approval: '◇',
  question: '?',
  failing: '✕',
  error: '!',
  interrupted: '‖',
  done: '✓',
  idle: '·',
};
const SB_LIST_LIMIT = 30;
const SB_UNASSIGNED_KIND = 'unassigned';
/** Phase 2 gate for "save to memory" (§4.7). Phase 1 keeps the slot but never shows it. */
const SB_SAVE_TO_MEMORY_PHASE = false;
const SB_DISPATCH_PROTOCOLS = new Set(['http:', 'https:', 'dsh-app:']);
function sbStateRank(state) {
  const i = SB_STATES.indexOf(state);
  return i === -1 ? SB_STATES.length : i;
}
function sbIsAttention(state) {
  return SB_ATTENTION.has(state);
}

/** `error` / `warning` / '' — the 2px bar and glyph tone (§2.7.1). */
function sbStateTone(state) {
  if (state === 'error' || state === 'failing') return 'error';
  if (state === 'approval' || state === 'question' || state === 'interrupted') return 'warning';
  return '';
}

function toMs(iso) {
  if (typeof iso === 'number' && Number.isFinite(iso)) return iso;
  if (typeof iso !== 'string' || !iso) return 0;
  const ms = Date.parse(iso);
  return Number.isFinite(ms) ? ms : 0;
}
function sbActivityMs(session) {
  return toMs(session?.lastActivityAt) || toMs(session?.stateAt) || 0;
}

function pad2(n) {
  return String(n).padStart(2, '0');
}

/**
 * Time label per §4.2: < 60 s "just now"; < 1 h "N min ago"; same day "HH:mm";
 * another day "MM-DD". Returns '' for a missing time.
 */
function sbFormatTime(t, iso, now = Date.now()) {
  const ms = toMs(iso);
  if (!ms) return '';
  const diff = Math.max(0, now - ms);
  if (diff < 60_000) return t('sidebar.time.justNow');
  if (diff < 3_600_000) return t('sidebar.time.minutesAgo', { n: Math.floor(diff / 60_000) });
  const d = new Date(ms);
  const n = new Date(now);
  const sameDay = d.getFullYear() === n.getFullYear() && d.getMonth() === n.getMonth() && d.getDate() === n.getDate();
  if (sameDay) return `${pad2(d.getHours())}:${pad2(d.getMinutes())}`;
  return `${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`;
}

/** Clock time for evidence rows (`14:02`), or `MM-DD HH:mm` on another day. */
function sbFormatClock(iso, now = Date.now()) {
  const ms = toMs(iso);
  if (!ms) return '';
  const d = new Date(ms);
  const n = new Date(now);
  const hm = `${pad2(d.getHours())}:${pad2(d.getMinutes())}`;
  const sameDay = d.getFullYear() === n.getFullYear() && d.getMonth() === n.getMonth() && d.getDate() === n.getDate();
  return sameDay ? hm : `${pad2(d.getMonth() + 1)}-${pad2(d.getDate())} ${hm}`;
}

/** "Updated" time: the newer of `reconciledAt` and `eventAt` (§4.2). */
function sbSnapshotUpdatedAt(snapshot) {
  const a = toMs(snapshot?.reconciledAt);
  const b = toMs(snapshot?.eventAt);
  const m = Math.max(a, b);
  return m ? new Date(m).toISOString() : '';
}

/** Plural helper: `key.one` for n === 1, `key.other` otherwise (both locales define both). */
function sbPlural(t, key, n, vars = {}) {
  return t(`${key}.${n === 1 ? 'one' : 'other'}`, { n, ...vars });
}

/**
 * Shorten a shell command for one-line display (§4.3 `compactCommandTitle(cmd, 48)`):
 * collapse whitespace, drop a leading `cd … &&`, then cut at `max` with an ellipsis.
 */
function sbCompactCommand(cmd, max = 48) {
  let s = String(cmd ?? '').replace(/\s+/g, ' ').trim();
  s = s.replace(/^cd\s+\S+\s*&&\s*/, '');
  if (s.length <= max) return s;
  return `${s.slice(0, Math.max(1, max - 1)).trimEnd()}…`;
}

const MILESTONE_PREFIX = /^(?:阶段[:：]\s*|Phase:\s*)/i;

/**
 * Second line (§4.3). The host sends `line2: { kind, text }` already chosen by priority;
 * the client only adds the localized prefix. Returns `{ text, empty }`; `empty` renders
 * a tertiary `—` (an in-row empty value, not a degradation placeholder).
 */
function sbLine2(t, session) {
  const state = session?.state;
  const kind = session?.line2?.kind || '';
  const raw = typeof session?.line2?.text === 'string' ? session.line2.text.trim() : '';
  if (state === 'approval' || kind === 'approval') {
    if (raw) return { text: t('sidebar.line2.approval', { text: raw }), empty: false };
  }
  if (state === 'question' || kind === 'question') {
    return { text: raw ? t('sidebar.line2.question', { text: raw }) : t('sidebar.line2.questionBare'), empty: false };
  }
  if (state === 'error' || kind === 'error') {
    if (raw) return { text: t('sidebar.line2.error', { text: raw }), empty: false };
  }
  if (state === 'interrupted' || kind === 'interrupted') {
    return { text: t('sidebar.line2.interrupted'), empty: false };
  }
  if (kind === 'milestone' && raw) {
    const topic = raw.replace(MILESTONE_PREFIX, '').trim();
    if (topic) return { text: t('sidebar.line2.milestone', { text: topic }), empty: false };
  }
  if (raw) return { text: raw, empty: false };
  return { text: '—', empty: true };
}

/**
 * Context level (§4.6): only for other sessions, only when enabled and Strata exists,
 * hidden below 0.65. Returns null (render nothing) or `{ pct, tone }`.
 */
function sbRatio(session, { currentSessionId, settings, capabilities } = {}) {
  if (!session || session.id === currentSessionId) return null;
  if (settings && settings.showContextLevel === false) return null;
  if (capabilities && capabilities.strata === false) return null;
  const r = session.ratio;
  if (typeof r !== 'number' || !Number.isFinite(r) || r < 0.65) return null;
  return { pct: Math.round(r * 100), tone: r >= 0.75 ? 'error' : 'warning' };
}

/** Branch label: hidden for main / master / detached / empty (§4.3). */
function sbBranch(session) {
  const b = typeof session?.branch === 'string' ? session.branch.trim() : '';
  if (!b || b === 'main' || b === 'master' || b === 'HEAD' || /^detached\b/i.test(b) || /^\(HEAD/.test(b)) return '';
  return b;
}
function sbByActivityDesc(a, b) {
  return sbActivityMs(b) - sbActivityMs(a);
}

function byRankThenActivity(a, b) {
  return sbStateRank(a.state) - sbStateRank(b.state) || sbByActivityDesc(a, b);
}

/** Sessions with a usable id and a known state; later duplicates of an id are dropped. */
function sbSessions(snapshot) {
  const list = Array.isArray(snapshot?.sessions) ? snapshot.sessions : [];
  const seen = new Set();
  const out = [];
  for (const s of list) {
    if (!s || typeof s.id !== 'string' || !s.id || seen.has(s.id)) continue;
    if (!SB_STATES.includes(s.state)) continue;
    seen.add(s.id);
    out.push(s);
  }
  return out;
}
function sbProjectsById(snapshot) {
  const map = new Map();
  for (const p of Array.isArray(snapshot?.projects) ? snapshot.projects : []) {
    if (p && typeof p.projectId === 'string') map.set(p.projectId, p);
  }
  return map;
}

/**
 * "This project" view (§4.2): resolves the project of the session the sidebar is mounted
 * in, then splits its sessions into attention (priority order) and the rest
 * (running → done → idle, newest first). No session appears in both lists.
 */
function sbCurrentView(snapshot, currentSessionId) {
  const sessions = sbSessions(snapshot);
  const projects = sbProjectsById(snapshot);
  const mine = sessions.find((s) => s.id === currentSessionId) || null;
  const projectId = mine?.projectId || '';
  const project = projectId ? projects.get(projectId) || null : null;
  if (!projectId) return { projectId: '', project: null, unassigned: false, attention: [], rest: [] };
  const inProject = sessions.filter((s) => s.projectId === projectId);
  const attention = inProject.filter((s) => sbIsAttention(s.state)).sort(byRankThenActivity);
  const rest = inProject.filter((s) => !sbIsAttention(s.state)).sort(byRankThenActivity);
  const unassigned = project?.kind === SB_UNASSIGNED_KIND || projectId === SB_UNASSIGNED_KIND;
  return { projectId, project, unassigned, attention, rest };
}

/** "All" view (§4.2): attention / running / recently done; idle never appears. */
function sbAllView(snapshot) {
  const sessions = sbSessions(snapshot);
  const attention = sessions.filter((s) => sbIsAttention(s.state)).sort(byRankThenActivity);
  const running = sessions.filter((s) => s.state === 'running').sort(sbByActivityDesc);
  const done = sessions.filter((s) => s.state === 'done').sort(sbByActivityDesc);
  return { attention, running, done };
}

/** "Fix in new session" (§4.4): failing / error, live origin, host can dispatch. */
function sbCanFix(session, { protocol, capabilities } = {}) {
  if (!session || (session.state !== 'failing' && session.state !== 'error')) return false;
  if (!SB_DISPATCH_PROTOCOLS.has(String(protocol || '').toLowerCase())) return false;
  return capabilities?.dispatch === true;
}

/** "Send to this session…" (§4.4): idle / done, live origin, host can dispatch. */
function sbCanDispatch(session, { protocol, capabilities } = {}) {
  if (!session || (session.state !== 'idle' && session.state !== 'done')) return false;
  if (!SB_DISPATCH_PROTOCOLS.has(String(protocol || '').toLowerCase())) return false;
  return capabilities?.dispatch === true;
}

/** "Save to memory" (§4.7). Phase 1: always false (SB_SAVE_TO_MEMORY_PHASE). */
function sbCanSaveToMemory(session, project, { settings, capabilities, phase2 = SB_SAVE_TO_MEMORY_PHASE } = {}) {
  if (!phase2) return false;
  if (!session || session.state !== 'done') return false;
  if (!capabilities?.mem0Context || !capabilities?.mem0Milestone) return false;
  if (settings && settings.offerSaveToMemory === false) return false;
  if (!project || project.kind === SB_UNASSIGNED_KIND || project.projectId === SB_UNASSIGNED_KIND) return false;
  return true;
}

/** Project background (§4.2 #4): Phase 2 only, non-empty, setting on. */
function sbBackground(project, { settings, capabilities } = {}) {
  const bg = project?.background;
  if (!bg || !capabilities?.mem0Context) return null;
  if (settings && settings.showProjectBackground === false) return null;
  const text = typeof bg === 'string' ? bg : typeof bg.text === 'string' ? bg.text : '';
  if (!text.trim()) return null;
  const items = Number.isFinite(bg.items) ? bg.items : Array.isArray(bg.items) ? bg.items.length : 1;
  return { text: text.length > 600 ? `${text.slice(0, 599)}…` : text, items };
}

/** Goal editor input → `{ text, criteria }` with SPEC limits (≤120 chars, ≤10 criteria). */
function sbNormalizeGoalInput(text, criteriaText) {
  const goal = String(text ?? '').replace(/\s+/g, ' ').trim().slice(0, 120);
  const criteria = String(criteriaText ?? '')
    .split('\n')
    .map((line) => line.replace(/^\s*(?:[-*•]|\d+[.)])\s*/, '').replace(/\s+/g, ' ').trim().slice(0, 120))
    .filter(Boolean)
    .slice(0, 10);
  return { text: goal, criteria };
}

/**
 * Normalize a `getSessionDetail` response (§5.2) defensively; unknown fields are ignored
 * and missing sections come back empty so the UI can hide them.
 */
function sbNormalizeDetail(raw) {
  const d = raw && typeof raw === 'object' ? raw : {};
  const evidence = (Array.isArray(d.evidence) ? d.evidence : [])
    .filter((e) => e && typeof e === 'object')
    .slice(0, 5)
    .map((e) => ({
      id: typeof e.id === 'string' ? e.id : typeof e.evidenceId === 'string' ? e.evidenceId : '',
      status: e.status === 'failed' || e.status === 'passed' ? e.status : 'other',
      exitCode: Number.isInteger(e.exitCode) ? e.exitCode : null,
      command: String(e.command ?? ''),
      counts: e.counts && Number.isFinite(e.counts.passed) && Number.isFinite(e.counts.total) ? e.counts : null,
      at: e.finishedAt || e.at || '',
    }));
  let changes = null;
  if (d.changes && typeof d.changes === 'object') {
    const paths = (Array.isArray(d.changes.paths) ? d.changes.paths : Array.isArray(d.changes.files) ? d.changes.files : [])
      .map((p) => (typeof p === 'string' ? p : typeof p?.path === 'string' ? p.path : ''))
      .filter(Boolean);
    const count = Number.isFinite(d.changes.count)
      ? d.changes.count
      : Number.isFinite(d.changes.files)
        ? d.changes.files
        : paths.length;
    if (count > 0) {
      changes = {
        count,
        added: Number.isFinite(d.changes.added) ? d.changes.added : 0,
        removed: Number.isFinite(d.changes.removed) ? d.changes.removed : 0,
        paths: paths.slice(0, 5),
      };
    }
  }
  const todoRaw = Array.isArray(d.todo) ? d.todo : Array.isArray(d.todo?.items) ? d.todo.items : [];
  const todo = todoRaw
    .filter((it) => it && (typeof it.text === 'string' || typeof it.content === 'string'))
    .slice(0, 8)
    .map((it) => ({
      text: String(it.text ?? it.content),
      status: it.status === 'completed' || it.status === 'in_progress' ? it.status : 'pending',
    }));
  const folds = (Array.isArray(d.folds) ? d.folds : [])
    .map((f) => (typeof f === 'string' ? f : typeof f?.topic === 'string' ? f.topic : ''))
    .filter(Boolean)
    .slice(0, 3);
  return { evidence, changes, todo, folds };
}

/** One evidence line: `exit 1 · npm test · 14:02` or `55/55 PASS · npm test · 14:02`. */
function sbEvidenceText(ev, now = Date.now()) {
  const parts = [];
  if (ev.counts) parts.push(`${ev.counts.passed}/${ev.counts.total} ${ev.status === 'failed' ? 'FAIL' : 'PASS'}`);
  else if (ev.exitCode !== null) parts.push(`exit ${ev.exitCode}`);
  if (ev.command) parts.push(sbCompactCommand(ev.command, 48));
  const clock = sbFormatClock(ev.at, now);
  if (clock) parts.push(clock);
  return parts.join(' · ');
}

// ---- src/ui/sidebar.js
// DSH-Slate right sidebar "Projects" tab (SPEC §4.2–§4.7). M3-owned.
// Concatenated into lib/client.js after src/client.js (which defines `React` and `h`) and
// src/ui/model.js (the pure `sb*` helpers). Not an ES module: no import / export here.

const {
  useCallback: sbUseCallback,
  useEffect: sbUseEffect,
  useMemo: sbUseMemo,
  useRef: sbUseRef,
  useState: sbUseState,
} = React;

const SB_VIEW_KEY = 'dsh-slate:view';
const SB_COLLAPSED_KEY = 'dsh-slate:collapsed';
const SB_FREEZE_RELEASE_MS = 150;
const SB_TICK_MS = 30_000;
const SB_REFRESH_ERROR_MS = 3000;
const SB_NOTICE_MS = 4000;

function sbReadStorage(key, fallback) {
  try {
    const raw = typeof localStorage !== 'undefined' ? localStorage.getItem(key) : null;
    return raw === null || raw === undefined ? fallback : raw;
  } catch {
    return fallback;
  }
}

function sbWriteStorage(key, value) {
  try {
    if (typeof localStorage !== 'undefined') localStorage.setItem(key, value);
  } catch {
    // Storage may be unavailable (private mode, sandbox); the UI keeps working.
  }
}

function sbReadCollapsed() {
  try {
    const parsed = JSON.parse(sbReadStorage(SB_COLLAPSED_KEY, '{}'));
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : {};
  } catch {
    return {};
  }
}

function sbErrorMessage(t, err) {
  const msg = err && typeof err.message === 'string' ? err.message.trim() : '';
  return msg || t('sidebar.error.generic');
}

function sbProtocol() {
  try {
    return typeof location !== 'undefined' ? String(location.protocol || '') : '';
  } catch {
    return '';
  }
}

function sbToIdSet(value) {
  if (!value) return new Set();
  if (value instanceof Set) return value;
  if (Array.isArray(value)) return new Set(value);
  if (typeof value[Symbol.iterator] === 'function') return new Set([...value]);
  if (typeof value === 'object') return new Set(Object.keys(value).filter((k) => value[k]));
  return new Set();
}

function SbIcon({ name }) {
  if (name === 'refresh') {
    return h(
      'svg',
      { width: 14, height: 14, viewBox: '0 0 16 16', fill: 'none', 'aria-hidden': 'true' },
      h('path', {
        d: 'M13.2 6.4A5.5 5.5 0 1 0 13.5 9',
        stroke: 'currentColor',
        strokeWidth: 1.4,
        strokeLinecap: 'round',
      }),
      h('path', { d: 'M13.6 2.8v3.8H9.8', stroke: 'currentColor', strokeWidth: 1.4, strokeLinecap: 'round', strokeLinejoin: 'round' })
    );
  }
  return null;
}

/* ------------------------------------------------------------------ header */

function SbHeader({ t, view, setView, snapshot, failures, headerNow, refreshing, refreshFailed, onRefresh }) {
  let updatedText = '';
  let updatedError = false;
  if (refreshFailed) {
    updatedText = t('sidebar.updatedFailed');
    updatedError = true;
  } else if (failures >= 2) {
    updatedText = t('shell.unavailable');
  } else if (snapshot) {
    const at = sbSnapshotUpdatedAt(snapshot);
    const label = at ? sbFormatTime(t, at, headerNow) : '';
    updatedText = label ? t('sidebar.updated', { time: label }) : '';
  }
  const segBtn = (id, label) =>
    h(
      'button',
      {
        key: id,
        type: 'button',
        className: 'sl-seg-btn',
        'data-view': id,
        'data-active': view === id ? 'true' : 'false',
        'aria-pressed': view === id ? 'true' : 'false',
        onClick: () => setView(id),
      },
      label
    );
  return h(
    'div',
    { className: 'sl-head' },
    h(
      'div',
      { className: 'sl-seg', role: 'group', 'aria-label': t('sidebar.view.label') },
      segBtn('current', t('sidebar.view.current')),
      segBtn('all', t('sidebar.view.all'))
    ),
    h(
      'div',
      { className: 'sl-head-right' },
      updatedText
        ? h('span', { className: 'sl-updated', 'data-error': updatedError ? 'true' : 'false', 'aria-live': 'polite' }, updatedText)
        : null,
      h(
        'button',
        {
          type: 'button',
          className: 'sl-refresh-btn',
          'aria-label': t('sidebar.refresh'),
          title: t('sidebar.refresh'),
          'aria-busy': refreshing ? 'true' : 'false',
          onClick: onRefresh,
        },
        h(SbIcon, { name: 'refresh' })
      )
    )
  );
}

/* -------------------------------------------------------------------- goal */

function SbGoal({ t, project, goal, callRpc, onSaved }) {
  const [editing, setEditing] = sbUseState(false);
  const [showCriteria, setShowCriteria] = sbUseState(false);
  const [text, setText] = sbUseState('');
  const [criteriaText, setCriteriaText] = sbUseState('');
  const [saving, setSaving] = sbUseState(false);
  const [error, setError] = sbUseState('');
  const inputRef = sbUseRef(null);

  const criteria = Array.isArray(goal?.criteria) ? goal.criteria.filter((c) => typeof c === 'string' && c.trim()) : [];
  const goalText = typeof goal?.text === 'string' ? goal.text.trim() : '';

  const startEdit = () => {
    setText(goalText);
    setCriteriaText(criteria.join('\n'));
    setError('');
    setEditing(true);
  };

  sbUseEffect(() => {
    if (editing && inputRef.current) inputRef.current.focus();
  }, [editing]);

  const cancel = () => {
    if (saving) return;
    setEditing(false);
    setError('');
  };

  const save = async (forceClear = false) => {
    if (saving) return;
    const next = sbNormalizeGoalInput(forceClear ? '' : text, forceClear ? '' : criteriaText);
    const payload = { projectId: project.projectId };
    if (Number.isInteger(project.revision)) payload.expectedRevision = project.revision;
    setSaving(true);
    setError('');
    try {
      if (next.text) {
        await callRpc('setGoal', { ...payload, text: next.text, criteria: next.criteria });
        onSaved(project.projectId, { text: next.text, criteria: next.criteria });
      } else {
        await callRpc('clearGoal', payload);
        onSaved(project.projectId, null);
      }
      setEditing(false);
    } catch (err) {
      // Show the failure in place; the previous goal was never replaced (§4.2).
      setError(err?.code === 'slate/conflict' ? t('sidebar.goal.conflict') : t('sidebar.goal.saveFailed', { message: sbErrorMessage(t, err) }));
    } finally {
      setSaving(false);
    }
  };

  if (editing) {
    return h(
      'div',
      { className: 'sl-goal-wrap', 'data-editing': 'true' },
      h(
        'div',
        { className: 'sl-goal-editor' },
        h(
          'div',
          { className: 'sl-goal-row' },
          h('input', {
            ref: inputRef,
            className: 'sl-input',
            type: 'text',
            value: text,
            maxLength: 120,
            'aria-label': t('sidebar.goal.inputLabel'),
            placeholder: t('sidebar.goal.placeholder'),
            disabled: saving,
            onChange: (e) => setText(e.target.value),
            onKeyDown: (e) => {
              if (e.key === 'Enter' && !e.nativeEvent?.isComposing) {
                e.preventDefault();
                void save();
              } else if (e.key === 'Escape') {
                e.preventDefault();
                cancel();
              }
            },
          }),
          h(
            'button',
            {
              type: 'button',
              className: 'sl-goal-more',
              'aria-label': t('sidebar.goal.criteriaToggle'),
              title: t('sidebar.goal.criteria'),
              'aria-expanded': showCriteria ? 'true' : 'false',
              onClick: () => setShowCriteria((v) => !v),
            },
            '⋯'
          )
        ),
        showCriteria
          ? h('textarea', {
              className: 'sl-textarea',
              rows: 4,
              value: criteriaText,
              'aria-label': t('sidebar.goal.criteria'),
              placeholder: t('sidebar.goal.criteriaHint'),
              disabled: saving,
              onChange: (e) => setCriteriaText(e.target.value),
              onKeyDown: (e) => {
                if (e.key === 'Escape') {
                  e.preventDefault();
                  cancel();
                } else if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) {
                  e.preventDefault();
                  void save();
                }
              },
            })
          : null,
        h(
          'div',
          { className: 'sl-goal-actions' },
          h(
            'button',
            { type: 'button', className: 'sl-btn-sm is-primary', disabled: saving, onClick: () => void save() },
            saving ? t('sidebar.goal.saving') : t('sidebar.goal.save')
          ),
          h('button', { type: 'button', className: 'sl-btn-sm', disabled: saving, onClick: cancel }, t('sidebar.goal.cancel')),
          goalText
            ? h('button', { type: 'button', className: 'sl-text-btn sl-goal-clear', disabled: saving, onClick: () => void save(true) }, t('sidebar.goal.clear'))
            : null
        ),
        error ? h('div', { className: 'sl-inline-error', role: 'alert' }, error) : null
      )
    );
  }

  return h(
    'div',
    { className: 'sl-goal-wrap' },
    h(
      'div',
      { className: 'sl-goal-row' },
      h(
        'button',
        {
          type: 'button',
          className: 'sl-goal-btn',
          'data-empty': goalText ? 'false' : 'true',
          title: goalText || t('sidebar.goal.placeholder'),
          'aria-label': goalText ? `${t('sidebar.goal.edit')}: ${goalText}` : t('sidebar.goal.placeholder'),
          onClick: startEdit,
        },
        goalText || t('sidebar.goal.placeholder')
      ),
      goalText
        ? h(
            'button',
            {
              type: 'button',
              className: 'sl-goal-more',
              'aria-label': t('sidebar.goal.criteriaToggle'),
              title: t('sidebar.goal.criteria'),
              'aria-expanded': showCriteria ? 'true' : 'false',
              onClick: () => setShowCriteria((v) => !v),
            },
            '⋯'
          )
        : null
    ),
    showCriteria && goalText
      ? criteria.length
        ? h('ol', { className: 'sl-criteria-list' }, criteria.map((c, i) => h('li', { key: i }, c)))
        : h('div', { className: 'sl-criteria-empty' }, t('sidebar.goal.criteriaEmpty'))
      : null,
    error ? h('div', { className: 'sl-inline-error', role: 'alert' }, error) : null
  );
}

/* ------------------------------------------------------------------ detail */

function SbOutput({ t, sessionId, evidenceId, callRpc, onClose }) {
  const [state, setState] = sbUseState({ status: 'loading', content: '', truncated: false });
  const [copied, setCopied] = sbUseState(false);
  sbUseEffect(() => {
    let alive = true;
    callRpc('getEvidenceOutput', { sessionId, evidenceId })
      .then((res) => {
        if (!alive) return;
        setState({ status: 'ready', content: String(res?.content ?? ''), truncated: res?.truncated === true });
      })
      .catch(() => {
        if (alive) setState({ status: 'unavailable', content: '', truncated: false });
      });
    return () => {
      alive = false;
    };
  }, [callRpc, sessionId, evidenceId]);

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(state.content);
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
    } catch {
      // Clipboard may be blocked; the text stays selectable in the box.
    }
  };

  if (state.status === 'loading') return h('div', { className: 'sl-detail-note' }, t('sidebar.detail.outputLoading'));
  if (state.status === 'unavailable') {
    return h(
      'div',
      { className: 'sl-output-bar is-left' },
      h('span', { className: 'sl-detail-note' }, t('sidebar.detail.outputUnavailable')),
      h('button', { type: 'button', className: 'sl-text-btn', onClick: onClose }, t('sidebar.detail.collapse'))
    );
  }
  return h(
    'div',
    { className: 'sl-output' },
    h('pre', { className: 'sl-output-box', tabIndex: 0 }, state.content),
    h(
      'div',
      { className: 'sl-output-bar' },
      state.truncated ? h('span', { className: 'sl-detail-note sl-output-trunc' }, t('sidebar.detail.outputTruncated')) : null,
      h('button', { type: 'button', className: 'sl-text-btn', onClick: copy }, copied ? t('sidebar.detail.copied') : t('sidebar.detail.copy')),
      h('button', { type: 'button', className: 'sl-text-btn', onClick: onClose }, t('sidebar.detail.collapse'))
    )
  );
}

function SbDetail({ t, session, project, ctx }) {
  const { callRpc, navigate, canFix, canDispatch, now } = ctx;
  const [state, setState] = sbUseState({ status: 'loading', data: null });
  const [attempt, setAttempt] = sbUseState(0);
  const [openOutput, setOpenOutput] = sbUseState('');
  const [dispatchOpen, setDispatchOpen] = sbUseState(false);
  const [brief, setBrief] = sbUseState('');
  const [busy, setBusy] = sbUseState(false);
  const [actionError, setActionError] = sbUseState('');

  sbUseEffect(() => {
    let alive = true;
    setState({ status: 'loading', data: null });
    callRpc('getSessionDetail', { sessionId: session.id })
      .then((res) => alive && setState({ status: 'ready', data: sbNormalizeDetail(res) }))
      .catch(() => alive && setState({ status: 'failed', data: null }));
    return () => {
      alive = false;
    };
  }, [callRpc, session.id, attempt]);

  const data = state.data;
  const runAction = async (fn) => {
    if (busy) return;
    setBusy(true);
    setActionError('');
    try {
      const res = await fn();
      if (res && typeof res.sessionId === 'string' && res.sessionId) navigate(res.sessionId, { force: true });
      setDispatchOpen(false);
      setBrief('');
    } catch (err) {
      setActionError(t('sidebar.action.failed', { message: sbErrorMessage(t, err) }));
    } finally {
      setBusy(false);
    }
  };

  const fix = () => {
    const failed = data?.evidence?.find((e) => e.status === 'failed' && e.id);
    return runAction(() => callRpc('dispatchFix', failed ? { sessionId: session.id, evidenceId: failed.id } : { sessionId: session.id }));
  };
  const sendBrief = () => {
    const text = brief.trim().slice(0, 2000);
    if (!text) return undefined;
    return runAction(() =>
      callRpc('dispatchSession', { projectId: session.projectId || project?.projectId, brief: text, targetSessionId: session.id })
    );
  };

  const blocks = [];
  if (state.status === 'loading') {
    blocks.push(h('div', { key: 'loading', className: 'sl-detail-note' }, t('sidebar.detail.loading')));
  } else if (state.status === 'failed') {
    blocks.push(
      h(
        'div',
        { key: 'failed', className: 'sl-detail-note' },
        t('sidebar.detail.failed'),
        ' ',
        h('button', { type: 'button', className: 'sl-text-btn', onClick: () => setAttempt((n) => n + 1) }, t('sidebar.detail.retry'))
      )
    );
  } else if (data) {
    if (data.evidence.length) {
      blocks.push(
        h(
          'div',
          { key: 'checks', className: 'sl-detail-block', 'data-block': 'checks' },
          h('div', { className: 'sl-detail-label' }, t('sidebar.detail.checks')),
          data.evidence.map((ev, i) => {
            const key = ev.id || `ev-${i}`;
            const isOpen = openOutput === key;
            return h(
              'div',
              { key, className: 'sl-ev' },
              h(
                'div',
                { className: 'sl-ev-row' },
                h(
                  'span',
                  { className: 'sl-ev-text', 'data-s': ev.status, title: ev.command },
                  h('span', { className: 'sl-ev-mark', 'aria-hidden': 'true' }, ev.status === 'failed' ? '✕' : ev.status === 'passed' ? '✓' : '·'),
                  ' ',
                  sbEvidenceText(ev, now)
                ),
                ev.id
                  ? h(
                      'button',
                      { type: 'button', className: 'sl-text-btn', 'aria-expanded': isOpen ? 'true' : 'false', onClick: () => setOpenOutput(isOpen ? '' : key) },
                      isOpen ? t('sidebar.detail.collapse') : t('sidebar.detail.viewOutput')
                    )
                  : null
              ),
              isOpen ? h(SbOutput, { t, sessionId: session.id, evidenceId: ev.id, callRpc, onClose: () => setOpenOutput('') }) : null
            );
          })
        )
      );
    }
    if (data.changes) {
      blocks.push(
        h(
          'div',
          { key: 'changes', className: 'sl-detail-block', 'data-block': 'changes' },
          h(
            'div',
            { className: 'sl-detail-label' },
            sbPlural(t, 'sidebar.detail.changes', data.changes.count, { added: data.changes.added, removed: data.changes.removed })
          ),
          data.changes.paths.length
            ? h('ul', { className: 'sl-path-list' }, data.changes.paths.map((p) => h('li', { key: p, title: p }, p)))
            : null
        )
      );
    }
    if (data.todo.length) {
      const statusKey = { completed: 'sidebar.detail.todo.completed', in_progress: 'sidebar.detail.todo.inProgress', pending: 'sidebar.detail.todo.pending' };
      blocks.push(
        h(
          'div',
          { key: 'todo', className: 'sl-detail-block', 'data-block': 'todo' },
          h('div', { className: 'sl-detail-label' }, t('sidebar.detail.todo')),
          h(
            'ul',
            { className: 'sl-plain-list' },
            data.todo.map((it, i) =>
              h(
                'li',
                { key: i, className: 'sl-todo', 'data-status': it.status },
                h('span', { className: 'sl-todo-status' }, t(statusKey[it.status])),
                h('span', { className: 'sl-todo-text', title: it.text }, it.text)
              )
            )
          )
        )
      );
    }
    if (data.folds.length) {
      blocks.push(
        h(
          'div',
          { key: 'folds', className: 'sl-detail-block', 'data-block': 'folds' },
          h('div', { className: 'sl-detail-label' }, t('sidebar.detail.folds')),
          h('ul', { className: 'sl-plain-list' }, data.folds.map((f, i) => h('li', { key: i, title: f }, f)))
        )
      );
    }
    if (!blocks.length) blocks.push(h('div', { key: 'empty', className: 'sl-detail-note' }, t('sidebar.detail.empty')));
  }

  const fixable = canFix(session);
  const dispatchable = canDispatch(session);
  return h(
    'div',
    { className: 'sl-detail', id: `sl-detail-${session.id}`, 'data-detail-for': session.id },
    blocks,
    h(
      'div',
      { className: 'sl-detail-actions' },
      h('button', { type: 'button', className: 'sl-btn-sm', 'data-action': 'open', onClick: () => navigate(session.id) }, t('sidebar.action.open')),
      fixable
        ? h(
            'button',
            { type: 'button', className: 'sl-btn-sm is-primary', 'data-action': 'fix', disabled: busy, onClick: fix },
            busy ? t('sidebar.action.working') : t('sidebar.action.fix')
          )
        : null,
      dispatchable && !dispatchOpen
        ? h(
            'button',
            { type: 'button', className: 'sl-btn-sm', 'data-action': 'dispatch', onClick: () => setDispatchOpen(true) },
            t('sidebar.action.dispatch')
          )
        : null
    ),
    dispatchable && dispatchOpen
      ? h(
          'div',
          { className: 'sl-dispatch-box', 'data-dispatch-box': 'true' },
          h('input', {
            className: 'sl-input',
            type: 'text',
            value: brief,
            maxLength: 2000,
            autoFocus: true,
            disabled: busy,
            placeholder: t('sidebar.action.dispatchPlaceholder'),
            'aria-label': t('sidebar.action.dispatchPlaceholder'),
            onChange: (e) => setBrief(e.target.value),
            onKeyDown: (e) => {
              if (e.key === 'Enter' && !e.nativeEvent?.isComposing) {
                e.preventDefault();
                void sendBrief();
              } else if (e.key === 'Escape') {
                e.preventDefault();
                setDispatchOpen(false);
              }
            },
          }),
          h(
            'button',
            { type: 'button', className: 'sl-btn-sm is-primary', disabled: busy || !brief.trim(), onClick: () => void sendBrief() },
            busy ? t('sidebar.action.working') : t('sidebar.action.dispatchSend')
          ),
          h(
            'button',
            { type: 'button', className: 'sl-btn-sm', disabled: busy, onClick: () => setDispatchOpen(false) },
            t('sidebar.action.dispatchCancel')
          )
        )
      : null,
    actionError ? h('div', { className: 'sl-inline-error', role: 'alert' }, actionError) : null
  );
}

/* --------------------------------------------------------------------- row */

function SbRow({ t, session, project, showProject, ctx }) {
  const { expandedId, setExpandedId, menuId, setMenuId, notice, navigate, rowNow, currentSessionId, settings, capabilities } = ctx;
  const expanded = expandedId === session.id;
  const menuOpen = menuId === session.id;
  const tone = sbStateTone(session.state);
  const line2 = sbLine2(t, session);
  const ratio = sbRatio(session, { currentSessionId, settings, capabilities });
  const branch = sbBranch(session);
  const time = sbFormatTime(t, session.lastActivityAt || session.stateAt, rowNow);
  const stateLabel = t(`sidebar.state.${session.state}`);
  const title = typeof session.title === 'string' && session.title.trim() ? session.title.trim() : session.id;
  const projectName = showProject && project ? (project.kind === SB_UNASSIGNED_KIND ? t('sidebar.project.unassigned') : project.name || '') : '';
  const canSave = sbCanSaveToMemory(session, project, { settings, capabilities });

  const toggle = () => {
    setMenuId('');
    setExpandedId(expanded ? '' : session.id);
  };

  return h(
    'div',
    {
      className: 'sl-row-wrap',
      'data-session-id': session.id,
      'data-state': session.state,
      'data-attention': tone && sbIsAttention(session.state) ? tone : undefined,
      'data-current': session.id === currentSessionId ? 'true' : undefined,
    },
    h(
      'div',
      {
        className: 'sl-row',
        role: 'button',
        tabIndex: 0,
        'aria-expanded': expanded ? 'true' : 'false',
        'aria-controls': expanded ? `sl-detail-${session.id}` : undefined,
        onClick: toggle,
        onKeyDown: (e) => {
          if (e.target !== e.currentTarget) return;
          if (e.key === 'Enter' || e.key === ' ') {
            e.preventDefault();
            toggle();
          }
        },
      },
      h(
        'div',
        { className: 'sl-line1' },
        h('span', { className: 'sl-glyph', 'data-s': session.state, role: 'img', 'aria-label': stateLabel, title: stateLabel }, SB_GLYPHS[session.state]),
        projectName ? h('span', { className: 'sl-proj-prefix', title: projectName }, `${projectName} ·`) : null,
        h('span', { className: 'sl-title', title }, title),
        branch ? h('span', { className: 'sl-branch', title: branch }, branch) : null,
        ratio
          ? h(
              'span',
              {
                className: 'sl-ratio',
                'data-tone': ratio.tone,
                title: t('sidebar.ratio.title', { n: ratio.pct }),
                'aria-label': t('sidebar.ratio.title', { n: ratio.pct }),
              },
              `${ratio.pct}%`
            )
          : null,
        time ? h('span', { className: 'sl-time' }, time) : null
      ),
      h('div', { className: 'sl-line2', 'data-empty': line2.empty ? 'true' : 'false', title: line2.empty ? undefined : line2.text }, line2.text)
    ),
    h(
      'button',
      {
        type: 'button',
        className: 'sl-more-btn',
        'aria-label': t('sidebar.more'),
        title: t('sidebar.more'),
        'aria-haspopup': 'menu',
        'aria-expanded': menuOpen ? 'true' : 'false',
        onClick: (e) => {
          e.stopPropagation();
          setMenuId(menuOpen ? '' : session.id);
        },
      },
      '⋯'
    ),
    menuOpen
      ? h(
          'div',
          {
            className: 'sl-menu',
            role: 'menu',
            onKeyDown: (e) => {
              if (e.key === 'Escape') setMenuId('');
            },
          },
          h(
            'button',
            {
              type: 'button',
              role: 'menuitem',
              className: 'sl-menu-item',
              onClick: () => {
                setMenuId('');
                navigate(session.id);
              },
            },
            t('sidebar.menu.open')
          ),
          // Phase 2 slot (§4.7): "save to memory" — sbCanSaveToMemory is false in Phase 1.
          canSave
            ? h(
                'button',
                { type: 'button', role: 'menuitem', className: 'sl-menu-item', disabled: session.milestoneSaved === true },
                session.milestoneSaved ? t('sidebar.menu.savedMemory') : t('sidebar.menu.saveMemory')
              )
            : null
        )
      : null,
    notice && notice.id === session.id ? h('div', { className: 'sl-row-notice', role: 'status' }, notice.text) : null,
    expanded ? h(SbDetail, { t, session, project, ctx }) : null
  );
}

function SbRows({ t, sessions, projects, showProject, ctx }) {
  return sessions.map((s) =>
    h(SbRow, { key: s.id, t, session: s, project: projects.get(s.projectId) || null, showProject, ctx })
  );
}

/* ---------------------------------------------------------------- sections */

function SbSection({ id, title, collapsible, collapsed, onToggle, children }) {
  return h(
    'section',
    { className: 'sl-sec', 'data-section': id },
    collapsible
      ? h(
          'button',
          {
            type: 'button',
            className: 'sl-sec-head is-toggle',
            'aria-expanded': collapsed ? 'false' : 'true',
            onClick: onToggle,
          },
          h('span', null, title),
          h('span', { className: 'sl-chev', 'aria-hidden': 'true' }, collapsed ? '▸' : '▾')
        )
      : h('div', { className: 'sl-sec-head' }, title),
    collapsed ? null : children
  );
}

function SbCurrentView({ t, snapshot, ctx, goalOverride, onGoalSaved, collapsed, toggleCollapsed }) {
  const [showAll, setShowAll] = sbUseState(false);
  const projects = sbUseMemo(() => sbProjectsById(snapshot), [snapshot]);
  const v = sbUseMemo(() => sbCurrentView(snapshot, ctx.currentSessionId), [snapshot, ctx.currentSessionId]);

  if (!v.projectId) return h('div', { className: 'sl-empty' }, t('sidebar.empty.noProject'));

  const project = v.project || { projectId: v.projectId, name: '', kind: '' };
  let goal = project.goal || null;
  if (goalOverride && goalOverride.projectId === v.projectId && !(snapshot.revision > goalOverride.baseRevision)) {
    goal = goalOverride.goal;
  }
  const visibleRest = showAll ? v.rest : v.rest.slice(0, SB_LIST_LIMIT);
  const hidden = v.rest.length - visibleRest.length;
  const background = sbBackground(project, { settings: snapshot.settings, capabilities: snapshot.capabilities });

  return h(
    'div',
    { className: 'sl-view', 'data-view': 'current', 'data-project-id': v.projectId },
    v.unassigned ? null : h(SbGoal, { key: v.projectId, t, project, goal, callRpc: ctx.callRpc, onSaved: onGoalSaved }),
    v.attention.length
      ? h(
          SbSection,
          { id: 'attention', title: t('sidebar.section.attention', { n: v.attention.length }) },
          h(SbRows, { t, sessions: v.attention, projects, showProject: false, ctx })
        )
      : null,
    v.rest.length
      ? h(
          SbSection,
          { id: 'sessions', title: t('sidebar.section.sessions', { n: v.rest.length }) },
          h(SbRows, { t, sessions: visibleRest, projects, showProject: false, ctx }),
          hidden > 0
            ? h(
                'button',
                { type: 'button', className: 'sl-more-rows', onClick: () => setShowAll(true) },
                sbPlural(t, 'sidebar.showEarlier', hidden)
              )
            : null
        )
      : null,
    !v.attention.length && !v.rest.length ? h('div', { className: 'sl-empty' }, t('sidebar.empty.current')) : null,
    background
      ? h(
          SbSection,
          {
            id: 'background',
            title: t('sidebar.section.background', { n: background.items }),
            collapsible: true,
            collapsed: collapsed.background !== false,
            onToggle: () => toggleCollapsed('background', collapsed.background === false),
          },
          h('div', { className: 'sl-bg-body' }, background.text, h('div', { className: 'sl-bg-src' }, t('sidebar.background.source')))
        )
      : null
  );
}

function SbAllView({ t, snapshot, ctx, collapsed, toggleCollapsed }) {
  const projects = sbUseMemo(() => sbProjectsById(snapshot), [snapshot]);
  const v = sbUseMemo(() => sbAllView(snapshot), [snapshot]);
  const groups = [
    ['attention', 'sidebar.section.attention', v.attention],
    ['running', 'sidebar.section.running', v.running],
    ['done', 'sidebar.section.recentDone', v.done],
  ].filter(([, , list]) => list.length > 0);
  if (!groups.length) return h('div', { className: 'sl-view', 'data-view': 'all' }, h('div', { className: 'sl-empty' }, t('sidebar.empty.all')));
  return h(
    'div',
    { className: 'sl-view', 'data-view': 'all' },
    groups.map(([id, key, list]) =>
      h(
        SbSection,
        {
          key: id,
          id,
          title: t(key, { n: list.length }),
          collapsible: true,
          collapsed: collapsed[id] === true,
          onToggle: () => toggleCollapsed(id, !(collapsed[id] === true)),
        },
        h(SbRows, { t, sessions: list, projects, showProject: true, ctx })
      )
    )
  );
}

/* -------------------------------------------------------------------- root */

/**
 * Sidebar body. `feedState` comes from the shared module-level feed (§5.1); everything
 * the list shows is taken from `shown`, which stops following the feed while the list is
 * hovered or focused (§4.5) and catches up 150 ms after both end.
 */
function SlateSidebar(props) {
  const { t, locale, feed, feedState, callRpc, openSession, sessionId, useSessions, useWorkspaces } = props;
  const currentSessionId = typeof sessionId === 'string' ? sessionId : '';

  const hostById = typeof useSessions === 'function' ? useSessions((s) => s?.byId) : null;
  const archivedRaw = typeof useWorkspaces === 'function' ? useWorkspaces((w) => w?.archivedSessionIds) : null;
  const archived = sbUseMemo(() => sbToIdSet(archivedRaw), [archivedRaw]);

  const [view, setViewState] = sbUseState(() => (sbReadStorage(SB_VIEW_KEY, 'current') === 'all' ? 'all' : 'current'));
  const [collapsed, setCollapsed] = sbUseState(sbReadCollapsed);
  const [shown, setShown] = sbUseState(() => feedState.snapshot);
  const [rowNow, setRowNow] = sbUseState(() => Date.now());
  const [headerNow, setHeaderNow] = sbUseState(() => Date.now());
  const [expandedId, setExpandedId] = sbUseState('');
  const [menuId, setMenuId] = sbUseState('');
  const [notice, setNotice] = sbUseState(null);
  const [refreshing, setRefreshing] = sbUseState(false);
  const [refreshFailed, setRefreshFailed] = sbUseState(false);
  const [goalOverride, setGoalOverride] = sbUseState(null);

  const latestRef = sbUseRef(feedState.snapshot);
  const frozenRef = sbUseRef(false);
  const hoverRef = sbUseRef(false);
  const focusRef = sbUseRef(false);
  const releaseTimer = sbUseRef(null);
  const bodyRef = sbUseRef(null);
  latestRef.current = feedState.snapshot;

  // Follow the feed unless frozen. Nothing shown yet means nothing to hold still.
  const shownRef = sbUseRef(shown);
  shownRef.current = shown;
  sbUseEffect(() => {
    if (!frozenRef.current || !shownRef.current) setShown(feedState.snapshot);
  }, [feedState.snapshot]);

  const clearRelease = () => {
    if (releaseTimer.current !== null) {
      clearTimeout(releaseTimer.current);
      releaseTimer.current = null;
    }
  };
  // `data-frozen` on the list mirrors the freeze for tests and debugging; it is set on the
  // element directly so freezing itself never re-renders the list.
  const markFrozen = (value) => {
    frozenRef.current = value;
    if (bodyRef.current) bodyRef.current.setAttribute('data-frozen', value ? 'true' : 'false');
  };
  const freeze = () => {
    clearRelease();
    markFrozen(true);
  };
  const focusInside = () => {
    const el = bodyRef.current;
    const active = typeof document !== 'undefined' ? document.activeElement : null;
    return Boolean(el && active && el !== active && el.contains(active));
  };
  // Live pointer check: a missed pointerleave (content swapped under a still pointer) must
  // not leave the list frozen, so the flags are re-read from the DOM before releasing.
  const hoverInside = () => {
    const el = bodyRef.current;
    try {
      return Boolean(el && el.matches(':hover'));
    } catch {
      return hoverRef.current;
    }
  };
  const scheduleRelease = () => {
    clearRelease();
    releaseTimer.current = setTimeout(() => {
      releaseTimer.current = null;
      focusRef.current = focusInside();
      hoverRef.current = hoverInside();
      if (hoverRef.current || focusRef.current) return;
      markFrozen(false);
      setShown(latestRef.current);
      setRowNow(Date.now());
    }, SB_FREEZE_RELEASE_MS);
  };
  sbUseEffect(() => clearRelease, []);

  // Watchdog: a focused element that unmounts (e.g. the goal input after saving) fires no
  // blur in every engine, and a pointerleave can be missed; re-check every 500 ms so the
  // list never stays frozen with nothing hovered or focused.
  sbUseEffect(() => {
    const id = setInterval(() => {
      if (frozenRef.current && releaseTimer.current === null && !hoverInside() && !focusInside()) {
        hoverRef.current = false;
        focusRef.current = false;
        scheduleRelease();
      }
    }, 500);
    return () => clearInterval(id);
  }, []);

  // Clocks: header text always ticks; row times only tick while not frozen (§4.5).
  sbUseEffect(() => {
    const id = setInterval(() => {
      const now = Date.now();
      setHeaderNow(now);
      if (!frozenRef.current) setRowNow(now);
    }, SB_TICK_MS);
    return () => clearInterval(id);
  }, []);

  sbUseEffect(() => {
    if (!notice) return undefined;
    const id = setTimeout(() => setNotice(null), SB_NOTICE_MS);
    return () => clearTimeout(id);
  }, [notice]);

  sbUseEffect(() => {
    if (!refreshFailed) return undefined;
    const id = setTimeout(() => setRefreshFailed(false), SB_REFRESH_ERROR_MS);
    return () => clearTimeout(id);
  }, [refreshFailed]);

  // Close the overflow menu on any outside click.
  sbUseEffect(() => {
    if (!menuId) return undefined;
    const onDown = (e) => {
      const wrap = e.target && typeof e.target.closest === 'function' ? e.target.closest('.sl-row-wrap') : null;
      if (!wrap || wrap.getAttribute('data-session-id') !== menuId) setMenuId('');
    };
    document.addEventListener('pointerdown', onDown, true);
    return () => document.removeEventListener('pointerdown', onDown, true);
  }, [menuId]);

  const setView = (next) => {
    setViewState(next);
    setExpandedId('');
    setMenuId('');
    sbWriteStorage(SB_VIEW_KEY, next);
  };

  const toggleCollapsed = (id, value) => {
    setCollapsed((prev) => {
      const next = { ...prev, [id]: value };
      sbWriteStorage(SB_COLLAPSED_KEY, JSON.stringify(next));
      return next;
    });
  };

  const onRefresh = async () => {
    if (refreshing) return;
    setRefreshing(true);
    setRefreshFailed(false);
    try {
      await callRpc('refresh', {});
      if (feed && typeof feed.refreshNow === 'function') await feed.refreshNow();
    } catch {
      setRefreshFailed(true);
    } finally {
      setRefreshing(false);
    }
  };

  // FR-12: archived / deleted sessions get an in-place notice instead of a jump.
  const navigate = sbUseCallback(
    (id, opts = {}) => {
      if (!id) return;
      if (!opts.force) {
        if (archived.has(id)) {
          setNotice({ id, text: t('sidebar.nav.archived') });
          return;
        }
        if (hostById && typeof hostById === 'object' && Object.keys(hostById).length > 0 && !hostById[id]) {
          setNotice({ id, text: t('sidebar.nav.missing') });
          return;
        }
      }
      try {
        openSession(id);
      } catch {
        setNotice({ id, text: t('sidebar.nav.failed') });
      }
    },
    [archived, hostById, openSession, t]
  );

  const snapshot = shown;
  const protocol = sbProtocol();
  const ctx = {
    callRpc,
    navigate,
    expandedId,
    setExpandedId,
    menuId,
    setMenuId,
    notice,
    rowNow,
    currentSessionId,
    settings: snapshot?.settings || {},
    capabilities: snapshot?.capabilities || {},
    now: rowNow,
    canFix: (s) => sbCanFix(s, { protocol, capabilities: snapshot?.capabilities }),
    canDispatch: (s) => sbCanDispatch(s, { protocol, capabilities: snapshot?.capabilities }),
  };

  const onGoalSaved = (projectId, goal) => {
    setGoalOverride({ projectId, goal, baseRevision: Number(latestRef.current?.revision) || 0 });
  };

  let body;
  if (!snapshot) {
    body = h('div', { className: 'sl-empty' }, feedState.failures >= 2 ? t('shell.unavailable') : t('shell.loading'));
  } else if (view === 'all') {
    body = h(SbAllView, { t, snapshot, ctx, collapsed, toggleCollapsed });
  } else {
    body = h(SbCurrentView, { t, snapshot, ctx, goalOverride, onGoalSaved, collapsed, toggleCollapsed });
  }

  return h(
    'div',
    {
      className: 'slate-root',
      'data-slate-shell': 'projects',
      'data-slate-session': currentSessionId,
      'data-slate-locale': locale,
      lang: locale,
    },
    h(SbHeader, {
      t,
      view,
      setView,
      snapshot: feedState.snapshot,
      failures: feedState.failures,
      headerNow,
      refreshing,
      refreshFailed,
      onRefresh,
    }),
    h(
      'div',
      {
        ref: bodyRef,
        className: 'sl-body',
        'data-frozen-scope': 'true',
        onPointerEnter: () => {
          hoverRef.current = true;
          freeze();
        },
        onPointerLeave: () => {
          hoverRef.current = false;
          if (!focusRef.current) scheduleRelease();
        },
        onFocus: () => {
          focusRef.current = true;
          freeze();
        },
        onBlur: (e) => {
          const next = e.relatedTarget;
          if (next && bodyRef.current && bodyRef.current.contains(next)) return;
          focusRef.current = false;
          if (!hoverRef.current) scheduleRelease();
        },
      },
      body
    )
  );
}
    return module.exports;
  }
});
