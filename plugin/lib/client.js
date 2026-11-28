window.__ModuleLoader__.load({
  id: "@lightcheng/dsh-slate",
  factory: (require) => {
    var module = { exports: {} };
    var exports = module.exports;
    const STYLE_CSS = ".sl-root {\n  --slate-bg: var(--dsw-alias-bg-base, #ffffff);\n  --slate-surface: var(--dsw-alias-bg-layer-1, #f6f6f6);\n  --slate-surface-hover: var(--dsw-alias-bg-layer-2, #ededed);\n  --slate-ink: var(--dsw-alias-label-primary, #1f2328);\n  --slate-muted: var(--dsw-alias-label-secondary, #656d76);\n  --slate-dimmed: var(--dsw-alias-label-dimmed, #8b9199);\n  --slate-border: var(--dsw-alias-border-l1, #e5e5e5);\n  --slate-danger: var(--dsw-alias-state-error-primary, #b4534d);\n  --slate-warn: var(--dsw-alias-state-warn-primary, #a76d22);\n\n  box-sizing: border-box;\n  height: 100%;\n  overflow-y: auto;\n  overflow-x: hidden;\n  background: var(--slate-bg);\n  color: var(--slate-ink);\n  padding: 16px 20px 28px;\n  font-family: var(--dsw-font-family, -apple-system, BlinkMacSystemFont, \"PingFang SC\", sans-serif);\n  font-size: max(14px, var(--dsh-content-font-size, 14px));\n  line-height: 1.5;\n  font-variant-numeric: tabular-nums;\n  color-scheme: inherit;\n}\n\n.sl-root *,\n.sl-root *::before,\n.sl-root *::after {\n  box-sizing: border-box;\n}\n\n.sl-root :where(button, input, textarea, select) {\n  font: inherit;\n  color: var(--slate-ink);\n}\n\n.sl-root button {\n  cursor: pointer;\n}\n\n.sl-root button:disabled {\n  cursor: not-allowed;\n  opacity: 0.55;\n}\n\n.sl-root button:focus-visible,\n.sl-root input:focus-visible,\n.sl-root textarea:focus-visible,\n.sl-root select:focus-visible,\n.sl-root [tabindex]:focus-visible {\n  outline: 2px solid var(--slate-ink);\n  outline-offset: 2px;\n}\n\n.sl-mast {\n  display: flex;\n  flex-wrap: wrap;\n  align-items: baseline;\n  gap: 6px 10px;\n  padding-bottom: 10px;\n  border-bottom: 1px solid var(--slate-border);\n}\n\n.sl-mast-title {\n  margin: 0;\n  font-size: 16px;\n  font-weight: 600;\n  line-height: 1.35;\n}\n\n.sl-workspace-tag {\n  font-size: 12px;\n  color: var(--slate-muted);\n  max-width: 170px;\n  overflow: hidden;\n  text-overflow: ellipsis;\n  white-space: nowrap;\n}\n\n.sl-mast-actions {\n  margin-left: auto;\n  display: inline-flex;\n  align-items: center;\n  gap: 10px;\n  flex-shrink: 0;\n}\n\n.sl-locale-btn {\n  border: 1px solid var(--slate-border);\n  background: var(--slate-bg);\n  color: var(--slate-muted);\n  padding: 1px 6px;\n  font-size: 12px;\n  line-height: 1.45;\n  border-radius: 0;\n}\n\n.sl-locale-btn:hover {\n  background: var(--slate-surface-hover);\n  color: var(--slate-ink);\n  border-color: var(--slate-muted);\n}\n\n.sl-locale-btn:active,\n.sl-text-btn:active {\n  opacity: 0.65;\n}\n\n.sl-text-btn {\n  border: 0;\n  background: none;\n  padding: 2px 0;\n  font-size: 12px;\n  color: var(--slate-muted);\n  text-decoration: none;\n}\n\n.sl-text-btn:hover {\n  color: var(--slate-ink);\n  text-decoration: underline;\n  text-underline-offset: 3px;\n}\n\n.sl-text-btn.is-danger {\n  color: var(--slate-danger);\n  font-weight: 500;\n}\n\n.sl-text-btn.is-danger:hover {\n  color: var(--slate-danger);\n}\n\n.sl-delete-confirm {\n  display: inline-flex;\n  align-items: center;\n  gap: 8px;\n}\n\n.sl-notice {\n  margin-top: 8px;\n  font-size: 12px;\n  color: var(--slate-muted);\n}\n\n.sl-notice.is-confirm {\n  color: var(--slate-ink);\n  background: var(--slate-surface);\n  border-left: 2px solid var(--slate-ink);\n  padding: 6px 10px;\n}\n\n.sl-notice.is-error {\n  color: var(--slate-danger);\n  background: var(--slate-surface);\n  border-left: 2px solid var(--slate-danger);\n  padding: 6px 10px;\n}\n\n.sl-notice.is-warn {\n  display: flex;\n  align-items: flex-start;\n  justify-content: space-between;\n  gap: 8px;\n  color: var(--slate-warn);\n  background: var(--slate-surface);\n  border-left: 2px solid var(--slate-warn);\n  padding: 6px 10px;\n}\n\n.sl-notice-dismiss {\n  flex-shrink: 0;\n  color: var(--slate-muted);\n}\n\n.sl-export-panel {\n  margin-top: 10px;\n  padding: 10px;\n  background: var(--slate-surface);\n  border: 1px solid var(--slate-border);\n}\n\n.sl-export-panel-head {\n  display: flex;\n  align-items: flex-start;\n  justify-content: space-between;\n  gap: 8px;\n  margin-bottom: 8px;\n  font-size: 12px;\n  line-height: 1.45;\n  color: var(--slate-muted);\n}\n\n.sl-export-fallback {\n  display: block;\n  width: 100%;\n  min-height: 140px;\n  max-height: 260px;\n  padding: 8px;\n  border: 1px solid var(--slate-border);\n  background: var(--slate-bg);\n  color: var(--slate-ink);\n  font-family: var(--dsh-font-family-code, ui-monospace, SFMono-Regular, Menlo, monospace);\n  font-size: 12px;\n  line-height: 1.45;\n  resize: vertical;\n  border-radius: 0;\n}\n\n.sl-goal {\n  padding: 16px 0;\n}\n\n.sl-kicker {\n  display: flex;\n  align-items: center;\n  gap: 10px;\n  font-size: 12px;\n  color: var(--slate-muted);\n}\n\n.sl-kicker-actions {\n  margin-left: auto;\n  display: flex;\n  align-items: center;\n  gap: 12px;\n}\n\n.sl-goal-title {\n  margin: 8px 0 6px;\n  font-size: 16px;\n  font-weight: 600;\n  line-height: 1.45;\n  text-wrap: pretty;\n  overflow-wrap: break-word;\n  word-break: normal;\n}\n\n.sl-goal-empty {\n  color: var(--slate-muted);\n  font-weight: 500;\n}\n\n.sl-criteria-list {\n  margin: 6px 0 0;\n  padding-left: 18px;\n  font-size: 14px;\n  line-height: 1.5;\n  color: var(--slate-muted);\n  overflow-wrap: break-word;\n  word-break: normal;\n}\n\n.sl-criteria-list li + li {\n  margin-top: 3px;\n}\n\n.sl-bootstrap {\n  margin-top: 10px;\n  padding: 12px;\n  background: var(--slate-surface);\n  border: 1px solid var(--slate-border);\n}\n\n.sl-bootstrap-desc {\n  margin: 0 0 8px;\n  font-size: 13px;\n  line-height: 1.5;\n  color: var(--slate-muted);\n}\n\n.sl-bootstrap-meta {\n  display: flex;\n  flex-direction: column;\n  gap: 4px;\n  margin-bottom: 10px;\n  font-size: 12px;\n  line-height: 1.45;\n  color: var(--slate-muted);\n  overflow-wrap: break-word;\n  word-break: normal;\n}\n\n.sl-bootstrap-sessions {\n  display: flex;\n  flex-direction: column;\n  gap: 6px;\n  margin-top: 4px;\n}\n\n.sl-bootstrap-sessions-head {\n  display: flex;\n  align-items: center;\n  justify-content: space-between;\n  gap: 8px;\n}\n\n.sl-bootstrap-sessions-list {\n  display: flex;\n  flex-direction: column;\n  gap: 4px;\n}\n\n.sl-bootstrap-sessions-list.is-expanded {\n  max-height: 210px;\n  overflow-y: auto;\n}\n\n.sl-session-chip {\n  display: flex;\n  align-items: center;\n  justify-content: space-between;\n  gap: 8px;\n  width: 100%;\n  padding: 5px 8px;\n  border: 1px solid var(--slate-border);\n  border-radius: 5px;\n  background: var(--slate-bg);\n  color: var(--slate-ink);\n  font-size: 12px;\n  line-height: 1.4;\n  text-align: left;\n  text-decoration: none;\n}\n\n.sl-session-chip-title {\n  flex: 1;\n  min-width: 0;\n  overflow: hidden;\n  text-overflow: ellipsis;\n  white-space: nowrap;\n}\n\n.sl-session-chip::after {\n  content: \"→\";\n  flex-shrink: 0;\n  color: var(--slate-dimmed);\n}\n\n.sl-session-chip:hover {\n  background: var(--slate-surface-hover);\n  border-color: var(--slate-muted);\n  color: var(--slate-ink);\n  text-decoration: none;\n}\n\n.sl-session-chip:hover::after {\n  color: var(--slate-ink);\n}\n\n.sl-bootstrap-actions {\n  display: flex;\n  flex-wrap: wrap;\n  gap: 8px;\n}\n\n.sl-override-chip {\n  display: inline-block;\n  font-size: 12px;\n  color: var(--slate-warn);\n}\n\n.sl-summary {\n  display: grid;\n  grid-template-columns: repeat(3, 1fr);\n  gap: 8px;\n  padding: 13px 0 14px;\n  border-top: 1px solid var(--slate-border);\n  border-bottom: 1px solid var(--slate-border);\n}\n\n.sl-summary-item {\n  display: flex;\n  flex-direction: column;\n  gap: 2px;\n}\n\n.sl-summary-item strong {\n  font-size: 18px;\n  font-weight: 600;\n  line-height: 1.25;\n}\n\n.sl-summary-item span {\n  font-size: 12px;\n  color: var(--slate-muted);\n}\n\n.sl-focus {\n  padding: 14px 0;\n  border-bottom: 1px solid var(--slate-border);\n}\n\n.sl-focus-head {\n  display: flex;\n  align-items: center;\n  justify-content: space-between;\n  font-size: 12px;\n  color: var(--slate-muted);\n}\n\n.sl-focus-severity {\n  color: var(--slate-danger);\n  font-weight: 600;\n}\n\n.sl-focus-title {\n  margin: 6px 0 8px;\n  font-size: 14px;\n  line-height: 1.55;\n  display: -webkit-box;\n  -webkit-line-clamp: 2;\n  -webkit-box-orient: vertical;\n  overflow: hidden;\n  overflow-wrap: break-word;\n  word-break: normal;\n}\n\n.sl-focus-link {\n  border: 0;\n  background: none;\n  padding: 0;\n  font-size: 13px;\n  color: var(--slate-ink);\n  font-weight: 500;\n}\n\n.sl-focus-link:hover {\n  text-decoration: underline;\n  text-underline-offset: 3px;\n}\n\n.sl-latest {\n  display: flex;\n  flex-direction: column;\n  gap: 4px;\n  padding: 13px 0;\n  border-bottom: 1px solid var(--slate-border);\n}\n\n.sl-latest-label {\n  font-size: 12px;\n  color: var(--slate-muted);\n}\n\n.sl-latest-link {\n  border: 0;\n  background: none;\n  padding: 0;\n  text-align: left;\n  font-size: 14px;\n  font-weight: 600;\n  color: var(--slate-ink);\n  overflow-wrap: break-word;\n  word-break: normal;\n}\n\n.sl-latest-link:hover {\n  text-decoration: underline;\n  text-underline-offset: 3px;\n}\n\n.sl-latest-evidence {\n  font-size: 12px;\n  line-height: 1.5;\n  color: var(--slate-muted);\n  overflow-wrap: break-word;\n  word-break: normal;\n  display: -webkit-box;\n  -webkit-line-clamp: 2;\n  -webkit-box-orient: vertical;\n  overflow: hidden;\n}\n\n.sl-observed {\n  padding: 12px 0;\n  border-bottom: 1px solid var(--slate-border);\n}\n\n.sl-observed-head-btn {\n  display: flex;\n  align-items: baseline;\n  gap: 6px;\n  width: 100%;\n  border: 0;\n  background: none;\n  padding: 2px 0;\n  text-align: left;\n  color: var(--slate-ink);\n}\n\n.sl-observed-head-btn:hover .sl-observed-title {\n  text-decoration: underline;\n  text-underline-offset: 3px;\n}\n\n.sl-observed-title {\n  font-size: 14px;\n  font-weight: 600;\n  line-height: 1.4;\n}\n\n.sl-observed-list {\n  display: flex;\n  flex-direction: column;\n  gap: 8px;\n  margin-top: 8px;\n}\n\n.sl-observed-item {\n  padding: 8px 10px;\n  background: var(--slate-surface);\n  border: 1px solid var(--slate-border);\n}\n\n.sl-observed-meta {\n  display: flex;\n  flex-wrap: wrap;\n  align-items: center;\n  gap: 6px;\n  font-size: 12px;\n  line-height: 1.45;\n  color: var(--slate-muted);\n}\n\n.sl-observed-status {\n  display: inline-flex;\n  align-items: center;\n  gap: 4px;\n  font-weight: 600;\n}\n\n.sl-observed-status.is-passed {\n  color: var(--slate-ink);\n}\n\n.sl-observed-status.is-failed {\n  color: var(--slate-danger);\n}\n\n.sl-observed-cmd {\n  margin-top: 6px;\n  padding: 6px 8px;\n  max-height: 88px;\n  overflow-y: auto;\n  background: var(--slate-bg);\n  border: 1px solid var(--slate-border);\n  font-family: var(--dsh-font-family-code, ui-monospace, SFMono-Regular, Menlo, monospace);\n  font-size: 12px;\n  line-height: 1.5;\n  color: var(--slate-ink);\n  white-space: pre-wrap;\n  overflow-wrap: break-word;\n  word-break: normal;\n  user-select: text;\n}\n\n.sl-observed-summary {\n  margin-top: 4px;\n  font-size: 12px;\n  line-height: 1.45;\n  color: var(--slate-muted);\n  display: -webkit-box;\n  -webkit-line-clamp: 2;\n  -webkit-box-orient: vertical;\n  overflow: hidden;\n  word-break: break-word;\n}\n\n.sl-observed-actions {\n  display: flex;\n  flex-wrap: wrap;\n  align-items: center;\n  gap: 12px;\n  margin-top: 6px;\n}\n\n.sl-observed-link-box {\n  margin-top: 8px;\n  padding-top: 8px;\n  border-top: 1px solid var(--slate-border);\n  display: flex;\n  flex-direction: column;\n  gap: 8px;\n}\n\n.sl-observed-link-select {\n  display: block;\n  width: 100%;\n  max-width: 100%;\n  min-width: 0;\n  padding: 6px 8px;\n  border: 1px solid var(--slate-border);\n  background: var(--slate-bg);\n  color: var(--slate-ink);\n  font-size: 13px;\n  line-height: 1.4;\n  border-radius: 0;\n  overflow: hidden;\n  text-overflow: ellipsis;\n}\n\n.sl-observed-link-btns {\n  display: flex;\n  justify-content: flex-end;\n  gap: 8px;\n}\n\n.sl-observed-item .sl-output-wrap {\n  margin-top: 4px;\n}\n\n.sl-section-head {\n  display: flex;\n  align-items: baseline;\n  gap: 8px;\n  margin: 20px 0 12px;\n}\n\n.sl-section-head h3 {\n  margin: 0;\n  font-size: 15px;\n  font-weight: 600;\n}\n\n.sl-section-head-actions {\n  margin-left: auto;\n  display: inline-flex;\n  align-items: center;\n  gap: 12px;\n  flex-shrink: 0;\n}\n\n.sl-section-count {\n  margin-left: auto;\n  font-size: 12px;\n  color: var(--slate-muted);\n}\n\n.sl-section-head-actions .sl-section-count {\n  margin-left: 0;\n}\n\n.sl-new-task-btn {\n  color: var(--slate-ink);\n  font-weight: 500;\n}\n\n.sl-filter-bar {\n  display: flex;\n  flex-wrap: wrap;\n  align-items: center;\n  gap: 6px;\n  margin: 0 0 12px;\n}\n\n.sl-filter-btn {\n  border: 1px solid var(--slate-border);\n  background: var(--slate-bg);\n  color: var(--slate-muted);\n  padding: 2px 9px;\n  font-size: 12px;\n  line-height: 1.5;\n  border-radius: 0;\n}\n\n.sl-filter-btn:hover {\n  background: var(--slate-surface-hover);\n  color: var(--slate-ink);\n}\n\n.sl-root .sl-filter-btn.is-active {\n  border-color: var(--slate-ink);\n  background: var(--slate-ink);\n  color: var(--slate-bg);\n  font-weight: 500;\n}\n\n.sl-create-task-editor {\n  margin: 0 0 14px;\n}\n\n.sl-task-group {\n  margin-top: 10px;\n}\n\n.sl-group-toggle {\n  display: flex;\n  align-items: center;\n  gap: 6px;\n  width: 100%;\n  border: 1px solid var(--slate-border);\n  background: var(--slate-surface);\n  color: var(--slate-muted);\n  padding: 7px 10px;\n  font-size: 13px;\n  font-weight: 500;\n  line-height: 1.4;\n  text-align: left;\n  border-radius: 0;\n}\n\n.sl-group-toggle:hover {\n  background: var(--slate-surface-hover);\n  color: var(--slate-ink);\n}\n\n.sl-group-caret {\n  display: inline-block;\n  width: 12px;\n  text-align: center;\n  flex-shrink: 0;\n  color: var(--slate-muted);\n}\n\n.sl-timeline-nested {\n  margin-top: 12px;\n}\n\n.sl-timeline {\n  border-left: 1px solid var(--slate-border);\n  margin-left: 5px;\n}\n\n.sl-task {\n  position: relative;\n  padding: 0 0 20px 20px;\n}\n\n.sl-task:last-child {\n  padding-bottom: 8px;\n}\n\n.sl-task::before {\n  content: \"\";\n  position: absolute;\n  left: -4px;\n  top: 7px;\n  width: 7px;\n  height: 7px;\n  border-radius: 50%;\n  background: var(--slate-dimmed);\n}\n\n.sl-task.is-done::before {\n  background: var(--slate-muted);\n}\n\n.sl-task.is-waiting::before {\n  background: var(--slate-bg);\n  border: 2px solid var(--slate-warn);\n  left: -5px;\n  top: 6px;\n}\n\n.sl-task.is-failed::before {\n  background: var(--slate-danger);\n}\n\n.sl-task.is-verified::before {\n  content: \"✓\";\n  display: grid;\n  place-items: center;\n  width: 13px;\n  height: 13px;\n  left: -7px;\n  top: 4px;\n  background: var(--slate-ink);\n  color: var(--slate-bg);\n  font-size: 9px;\n  font-weight: 700;\n  line-height: 1;\n}\n\n.sl-task-head {\n  display: flex;\n  align-items: flex-start;\n  gap: 10px;\n}\n\n.sl-task-head-main {\n  min-width: 0;\n  flex: 1;\n}\n\n.sl-task-title {\n  display: block;\n  width: 100%;\n  border: 0;\n  background: none;\n  padding: 0;\n  text-align: left;\n  font-size: 15px;\n  font-weight: 600;\n  line-height: 1.4;\n  color: var(--slate-ink);\n  overflow-wrap: break-word;\n  word-break: normal;\n}\n\n.sl-task-title:hover {\n  text-decoration: underline;\n  text-decoration-thickness: 1px;\n  text-underline-offset: 4px;\n}\n\n.sl-root .sl-task-title.is-unavailable,\n.sl-root .sl-latest-link.is-unavailable {\n  cursor: default;\n}\n\n.sl-task-title.is-unavailable:hover,\n.sl-latest-link.is-unavailable:hover {\n  text-decoration: none;\n}\n\n.sl-task.is-archived {\n  opacity: 0.78;\n}\n\n.sl-task-badge {\n  color: var(--slate-muted);\n}\n\n.sl-running-badge {\n  display: inline-flex;\n  align-items: center;\n  gap: 5px;\n  color: var(--slate-ink);\n  font-weight: 500;\n}\n\n.sl-running-dot {\n  width: 6px;\n  height: 6px;\n  border-radius: 50%;\n  background: var(--slate-ink);\n  flex-shrink: 0;\n  animation: sl-pulse 1.6s ease-in-out infinite;\n}\n\n@keyframes sl-pulse {\n  0%, 100% {\n    opacity: 0.35;\n  }\n  50% {\n    opacity: 1;\n  }\n}\n\n@media (prefers-reduced-motion: reduce) {\n  .sl-running-dot {\n    animation: none;\n    opacity: 0.85;\n  }\n}\n\n.sl-session-missing {\n  color: var(--slate-muted);\n}\n\n.sl-task-meta {\n  display: flex;\n  flex-wrap: wrap;\n  align-items: center;\n  gap: 6px;\n  margin-top: 4px;\n  font-size: 12px;\n  line-height: 1.45;\n  color: var(--slate-muted);\n}\n\n.sl-status-warn {\n  color: var(--slate-warn);\n}\n\n.sl-status-danger {\n  color: var(--slate-danger);\n}\n\n.sl-status-verified {\n  color: var(--slate-ink);\n  font-weight: 500;\n}\n\n.sl-task-pct {\n  font-size: 16px;\n  font-weight: 500;\n  white-space: nowrap;\n  color: var(--slate-ink);\n}\n\n.sl-deliverable {\n  margin-top: 7px;\n  font-size: 14px;\n  line-height: 1.55;\n  overflow-wrap: break-word;\n  word-break: normal;\n}\n\n.sl-deliverable-label {\n  font-size: 12px;\n  color: var(--slate-muted);\n  margin-right: 6px;\n}\n\n.sl-track {\n  height: 2px;\n  background: var(--slate-border);\n  margin-top: 10px;\n  overflow: hidden;\n}\n\n.sl-track-fill {\n  display: block;\n  height: 100%;\n  background: var(--slate-muted);\n  transition: width 0.2s ease;\n}\n\n.sl-task.is-verified .sl-track-fill {\n  background: var(--slate-ink);\n}\n\n.sl-task-actions {\n  display: flex;\n  flex-wrap: wrap;\n  gap: 12px;\n  margin-top: 9px;\n}\n\n.sl-dispatch-task-btn {\n  color: var(--slate-ink);\n  font-weight: 500;\n}\n\n.sl-dispatch-box {\n  margin-top: 8px;\n  padding: 8px 10px;\n  background: var(--slate-surface);\n  border: 1px solid var(--slate-border);\n  display: flex;\n  flex-direction: column;\n  gap: 8px;\n}\n\n.sl-dispatch-label {\n  font-size: 12px;\n  color: var(--slate-muted);\n}\n\n.sl-editor {\n  margin: 12px 0 4px;\n  padding: 12px;\n  background: var(--slate-surface);\n  border: 1px solid var(--slate-border);\n}\n\n.sl-goal-editor {\n  margin: 12px 0;\n}\n\n.sl-editor-head {\n  display: flex;\n  align-items: center;\n  justify-content: space-between;\n  font-size: 13px;\n  font-weight: 500;\n  color: var(--slate-ink);\n  margin-bottom: 10px;\n}\n\n.sl-field {\n  display: block;\n  margin-bottom: 10px;\n  font-size: 12px;\n  color: var(--slate-muted);\n}\n\n.sl-field input[type=\"text\"],\n.sl-field textarea,\n.sl-field select {\n  display: block;\n  width: 100%;\n  margin-top: 5px;\n  padding: 7px 9px;\n  border: 1px solid var(--slate-border);\n  background: var(--slate-bg);\n  color: var(--slate-ink);\n  font-size: 14px;\n  line-height: 1.45;\n  border-radius: 0;\n}\n\n.sl-field textarea {\n  resize: vertical;\n}\n\n.sl-editor input[type=\"range\"] {\n  display: block;\n  width: 100%;\n  margin: 8px 0 12px;\n  accent-color: var(--slate-ink);\n}\n\n.sl-field-grid {\n  display: grid;\n  grid-template-columns: 74px 1fr;\n  gap: 8px;\n}\n\n.sl-editor-note {\n  font-size: 12px;\n  color: var(--slate-muted);\n  margin-top: 4px;\n}\n\n.sl-editor-note.is-error {\n  color: var(--slate-danger);\n}\n\n.sl-editor-actions {\n  display: flex;\n  justify-content: flex-end;\n  gap: 8px;\n  margin-top: 12px;\n}\n\n.sl-btn {\n  border: 1px solid var(--slate-border);\n  background: var(--slate-bg);\n  color: var(--slate-ink);\n  padding: 5px 11px;\n  font-size: 13px;\n}\n\n.sl-btn:hover {\n  background: var(--slate-surface-hover);\n}\n\n.sl-root .sl-btn-primary {\n  border: 1px solid var(--slate-ink);\n  background: var(--slate-ink);\n  color: var(--slate-bg);\n  padding: 5px 12px;\n  font-size: 13px;\n}\n\n.sl-btn-primary:hover {\n  opacity: 0.88;\n}\n\n.sl-root .sl-btn-compact {\n  padding: 3px 9px;\n  font-size: 12px;\n  line-height: 1.45;\n}\n\n.sl-section-rule {\n  border-top: 1px solid var(--slate-border);\n  margin-top: 16px;\n}\n\n.sl-list-row {\n  border-bottom: 1px solid var(--slate-border);\n}\n\n.sl-row-trigger {\n  display: grid;\n  grid-template-columns: auto 1fr auto;\n  align-items: start;\n  gap: 8px;\n  width: 100%;\n  padding: 10px 0;\n  border: 0;\n  background: none;\n  text-align: left;\n  font-size: 14px;\n  line-height: 1.45;\n}\n\n.sl-row-trigger:hover {\n  background: var(--slate-surface);\n}\n\n.sl-row-title {\n  min-width: 0;\n  display: -webkit-box;\n  -webkit-line-clamp: 2;\n  -webkit-box-orient: vertical;\n  overflow: hidden;\n  overflow-wrap: break-word;\n  word-break: normal;\n}\n\n.sl-check-glyph {\n  font-weight: 600;\n  width: 16px;\n  text-align: center;\n}\n\n.sl-check.is-passed .sl-check-glyph {\n  color: var(--slate-ink);\n}\n\n.sl-check.is-failed .sl-check-glyph {\n  color: var(--slate-danger);\n}\n\n.sl-check.is-running .sl-check-glyph {\n  color: var(--slate-warn);\n}\n\n.sl-check.is-todo .sl-check-glyph {\n  color: var(--slate-muted);\n}\n\n.sl-row-label {\n  font-size: 12px;\n  line-height: 1.7;\n  color: var(--slate-muted);\n  white-space: nowrap;\n}\n\n.sl-issue-sev {\n  font-size: 12px;\n  font-weight: 600;\n  line-height: 1.7;\n}\n\n.sl-issue-sev.is-high {\n  color: var(--slate-danger);\n}\n\n.sl-issue-sev.is-low {\n  color: var(--slate-muted);\n}\n\n.sl-issue.is-resolved .sl-row-title {\n  color: var(--slate-muted);\n  text-decoration: line-through;\n}\n\n.sl-detail-panel {\n  display: flex;\n  flex-direction: column;\n  gap: 8px;\n  padding: 6px 0 14px 24px;\n  font-size: 13px;\n  line-height: 1.55;\n  color: var(--slate-muted);\n}\n\n.sl-detail-summary {\n  max-height: 120px;\n  overflow-y: auto;\n  white-space: pre-wrap;\n  overflow-wrap: break-word;\n  word-break: normal;\n}\n\n.sl-detail-meta {\n  display: flex;\n  flex-wrap: wrap;\n  align-items: center;\n  gap: 10px;\n  margin-top: 0;\n  font-size: 12px;\n  color: var(--slate-muted);\n}\n\n.sl-detail-actions {\n  display: flex;\n  flex-wrap: wrap;\n  align-items: center;\n  gap: 12px;\n  margin-top: 0;\n}\n\n.sl-code-line {\n  margin: 0;\n  padding: 8px 10px;\n  max-height: 96px;\n  overflow-y: auto;\n  background: var(--slate-surface);\n  border: 1px solid var(--slate-border);\n  border-left: 2px solid var(--slate-muted);\n  font-family: var(--dsh-font-family-code, ui-monospace, SFMono-Regular, Menlo, monospace);\n  font-size: 12px;\n  line-height: 1.5;\n  color: var(--slate-ink);\n  white-space: pre-wrap;\n  overflow-wrap: break-word;\n  word-break: normal;\n  user-select: text;\n}\n\n.sl-detail-panel > .sl-output-wrap {\n  margin-top: 0;\n}\n\n.sl-output-wrap {\n  margin-top: 8px;\n}\n\n.sl-output-panel {\n  margin-top: 6px;\n  padding: 8px;\n  background: var(--slate-surface);\n  border: 1px solid var(--slate-border);\n}\n\n.sl-output-toolbar {\n  display: flex;\n  align-items: center;\n  justify-content: flex-end;\n  gap: 12px;\n  margin-bottom: 6px;\n}\n\n.sl-output-note {\n  margin-bottom: 6px;\n  font-size: 12px;\n  line-height: 1.45;\n  color: var(--slate-muted);\n}\n\n.sl-output-note.is-warn {\n  color: var(--slate-warn);\n}\n\n.sl-output-note.is-error {\n  color: var(--slate-danger);\n}\n\n.sl-output-viewer {\n  margin: 0;\n  padding: 8px;\n  max-height: 260px;\n  overflow: auto;\n  background: var(--slate-bg);\n  border: 1px solid var(--slate-border);\n  font-family: var(--dsh-font-family-code, ui-monospace, SFMono-Regular, Menlo, monospace);\n  font-size: 12px;\n  line-height: 1.45;\n  color: var(--slate-ink);\n  white-space: pre-wrap;\n  word-break: break-word;\n  user-select: text;\n}\n\n.sl-empty {\n  padding: 14px 0;\n  font-size: 14px;\n  color: var(--slate-muted);\n}\n\n.sl-activity {\n  margin-top: 18px;\n  padding-top: 14px;\n  border-top: 1px solid var(--slate-border);\n}\n\n.sl-activity h3 {\n  margin: 0 0 10px;\n  font-size: 15px;\n  font-weight: 600;\n}\n\n.sl-activity-item {\n  margin: 0 0 8px;\n  padding: 0 0 0 12px;\n  font-size: 13px;\n  line-height: 1.5;\n  color: var(--slate-muted);\n  display: -webkit-box;\n  -webkit-line-clamp: 3;\n  -webkit-box-orient: vertical;\n  overflow: hidden;\n  overflow-wrap: break-word;\n  word-break: normal;\n}\n\n@media (max-width: 340px) {\n  .sl-root {\n    padding: 14px;\n  }\n  .sl-workspace-tag {\n    display: none;\n  }\n  .sl-field-grid {\n    grid-template-columns: 1fr;\n  }\n}\n\n.sl-tab-title {\n  display: inline-flex;\n  align-items: center;\n  gap: 6px;\n  line-height: 1;\n}\n\n.sl-tab-icon {\n  width: 16px;\n  height: 16px;\n  flex: none;\n  display: block;\n  object-fit: contain;\n}\n\n.sl-tab-icon-dark {\n  display: none;\n}\n\nbody[data-ds-dark-theme] .sl-tab-icon-light {\n  display: none;\n}\n\nbody[data-ds-dark-theme] .sl-tab-icon-dark {\n  display: block;\n}\n";
    const ICON_DARK_DATA_URL = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAADAAAAAwCAYAAABXAvmHAAAABGdBTUEAALGPC/xhBQAAACBjSFJNAAB6JgAAgIQAAPoAAACA6AAAdTAAAOpgAAA6mAAAF3CculE8AAAARGVYSWZNTQAqAAAACAABh2kABAAAAAEAAAAaAAAAAAADoAEAAwAAAAEAAQAAoAIABAAAAAEAAAAwoAMABAAAAAEAAAAwAAAAANs3bAwAAAHLaVRYdFhNTDpjb20uYWRvYmUueG1wAAAAAAA8eDp4bXBtZXRhIHhtbG5zOng9ImFkb2JlOm5zOm1ldGEvIiB4OnhtcHRrPSJYTVAgQ29yZSA2LjAuMCI+CiAgIDxyZGY6UkRGIHhtbG5zOnJkZj0iaHR0cDovL3d3dy53My5vcmcvMTk5OS8wMi8yMi1yZGYtc3ludGF4LW5zIyI+CiAgICAgIDxyZGY6RGVzY3JpcHRpb24gcmRmOmFib3V0PSIiCiAgICAgICAgICAgIHhtbG5zOmV4aWY9Imh0dHA6Ly9ucy5hZG9iZS5jb20vZXhpZi8xLjAvIj4KICAgICAgICAgPGV4aWY6Q29sb3JTcGFjZT4xPC9leGlmOkNvbG9yU3BhY2U+CiAgICAgICAgIDxleGlmOlBpeGVsWERpbWVuc2lvbj44NzA8L2V4aWY6UGl4ZWxYRGltZW5zaW9uPgogICAgICAgICA8ZXhpZjpQaXhlbFlEaW1lbnNpb24+ODcwPC9leGlmOlBpeGVsWURpbWVuc2lvbj4KICAgICAgPC9yZGY6RGVzY3JpcHRpb24+CiAgIDwvcmRmOlJERj4KPC94OnhtcG1ldGE+CpwG7ogAABJWSURBVGgF1Vr5b1zXdT7vzT7D4ZCmRFKk9s1KYtmWZW2WF8GO66BRUqBObNQ/NEZ/KBzEMZwNSdHElms0XdEiNbIYdhI3RqrETpEEdawgMRLKkmUtpmNZGyVSpESJlEhxZrgMZ5/3+n3n3jei2/4DvcM3dz/nO+eec+59d+jI/4/kLIC5sOyzwsdfMOADxZLvr7g0Wdg8mZvZMD073z1bKLQUixW3Wim75UpVyuWq1Bt1v1qtOvVaQ2r1Ouo1p1ate1695lfrdcfzGkq/Xvecer3q+A3P931PWBfxpNEg/zoanUbYdUtuJDIRT8TP3ZDp+sO3vv7okOM4Ab4AfJAr+P9TgFzJv3M8O/PkpYnsvVcmc+1T+VmZnZuXYrEopVJZIIBUqzWpVSFArQYwVWkAfMMjsJp4RIUycz4N5p6PNubm8Vn3fe3z/UZTjwAsoVBIYrF4obWt7VDXkiX/9tLff+V1NFOQALziDipNrYNgZDRffOb8ePZLI5enohMTUzJfLHrlSgWgq1IF2ArKdQKntgGWAjSQNxp1gAVoAGdZwaGMioJkuwHvqXDs1zY7lnWuDGk0PMz3Gi6SpFJpv7O7+/tbt277wp7PPVRYIISEmshR8P13IifHk98bGL32xOnBi6HZmTmvVC77FYCtASTNg3mjBk2TiQWrmqY2SUPp4Jt/AOTgg8wk1qFGNmjOVgDmKJ2oOrVFjHMcF4vk++VS0SkUCptz2ezNn3niqV/2vba3hpmqfNdQNt/HL6762sCFib8YODfil4oVbx6mUqLmaSoATY036tAmTICmYrRHbQUIDRACZ2IGAFpWbhRGPxTKmI9OZZkSmD8zV+dzLgRxQxCi5F29Mr77rf2/+Qe0GnLoba7Aqcn5TWdHLv9gaGQsXKnW/FK5AlOhydC2G3RUzT0usZqItWVqkDZN81FtGmABQJqEmoXaO8cGwK+Po6T6scLqqlgBVQsUCfVqtUx/uv1X937i4Ll3D45QuuYKjFy8+sWLY1PJ+WLJL5UIvmJMRrVPO4fWuQJqPgRsV0AdEmWoRR0V9t50Xto/lcjHfLGgKRCMlaCbQpAQ5WgqgG1WMJrU7OxsKD+V/TL6r5vQiYlC1+XxyT+6di2rWqfNYxXgtHBWAKrTbAhe7Z7lIIoAuDootA+wxhfQjzauBhkrEIAgyCYoC0gl0S8zztQ51oxXhNfx05gYMPzZmem7P/XYN9aSZJiThobHbsvmZzoRHim/AlB7JziApYlQCAoTCTnwB09XiAAR7K0vYBwBg4IKQzPFH4UyK0JTQn8TvPEDDa0EiXELTZDeAhWYOSgHiXtCpVxO5WdmdqJtUAWYnZ//UKFYVlBkYGJ2oF2j0UVtadm9a7OsWdbtz5cqzqH+U/J632EVjObAVMcKRcKM31EIQWEofNgICeEpkTq+NTsf+uOqKvhIWMFScYg42AdU/0pX8S8QniG6Ui7dwk4VYG5uvhexXjclCmCYMEwa8JmWhHzhz3fL8p5Ot1yFMyDE3bhmuWTSKfn+T34JXAQmsmPTh+Xh3bvQ3qI0jMatFpuaD7RqsXGFWGQ/6DDavfn2MXnxxz+TEpSKpmYKVo97SaPW6GGHCoCIk0GYwuSqWTIQC2J8GdHoYztvkaVLOp0KVByORJwzZwfl928ekkceflB+23dQzgxfkvWrV8hXH/szSbckXcy10ZMmA2xgZPCjTq62zRa0i+cI0+7L+nWr1Qefe+FliUUjTUycSolUyY1aC6sqQLlUjsGusAI1w0wjAUyIdtmoSU9Xh2BP8F/e+59yy8YPyXPPvySfeeQhiUajsviGjBw7fkZuXLVUorGYzBXKnto+YDXBatkIQ6aBJhf047BjpKLk5XJNbrt1o4RdY3KcoxrgaugwKFi8OOg4KgA82zXnGWxwlJCOCLv24LgUbHIqK+FwWFozafnrv/1n+fqXn5A7tt6um1wuPy0NRK3LY1ekiPALZycuu+EqROVt4NE8TfijEFYQwHJQ9Hligzt5EouHnGw2B0GKEo8nFRNlMNolTezdvq9bgAqgNkW7gkOxMyCuZxu0/+7AUbl3x2b51J98XHbduV06bmhXUEMjo9J//H0sc1gOv/Oe7HujTx647x4njIMYk4HPguo3AKr0TT95sYQ1Qw6lQXBHpgD+hy//RPcaYrnuBhikf1SEOM88I3YF4PmMGhr+VDMmMtCJQyFXTp8bln987kV57NGHZeWyHmi5Lu+dPCPP/tNziBhlSbdm1OG/+S/fk9d+/YZ0tLeDlok6C8QgWGAhYgNJo5etEijbedY6fuK0jF2ZkEQyReE0mX4KbLBhpTjB+ACk0Q2JxwGjfWP/uu1jXDyRlN8d6peDR47JPXffJdO5rOx/86CIG5GWdEYxhdywRGJJ+MOAHrV5PNb5hr/5pnL4IWuWtcAiGhSO6Y9GIpJIpWCH5qAQgDdjgqHGFNWE4BII2VgFPc+QoBUAhHlwc7Gs1PLsdF4mcgW5eiUrTigqyZZWHrQsXR+rFZY0BPKSCKMUgCChAH6CRBs3+Nln9g8dx72E4ylMkMD3A21BP4bgTycbJ643nGDz4vTAlCgQ29EgPJeHozGJJVJwshjqYW1zECnUhBUMZoOpAx9wGzBrxhYHgC0oFYT9BELBoGDTRa4kg5wNtsqCMRT0cY4ZrENRdp5+2h4lGDkIWsFyLD+YqWaGdk6kg69ZsUy23LxBxhe3ymwuL9PTcxAqghlWk7RhhGKej5SGZah2qzQXaBx0GTJDUIyrSlBcCp74qRYD2AjFMnd2JiVraesKBNGGjqcDdY4xI47m2f/B3fchAu2A8w7I6uXL5NYnHpdXfvZzOXn6jERwDOA7QQIrs3PrJslkWvWIwTaCIWMqgx8qwvAwQWPo/LAMDw/raio6fDEkEZ8KgEIwXjGzjjF2p7ROTH8DYTUdaoaUqHlosoZXxZs2rJNtW7bI1556Vk6cOKE+cfddd8nH/vgTcvHSqMzNFtSsHv/LR+X22zdhF+Wbmzm9mtdDQ5sCUQCst1lhcOLFwN4f/4ccPXYUew1X04Bnbv8oiZaZg5LZMICPyayAfZ8NTEgH6mrgBR1hbd3atfKL/9on779/QjLtN+jEg2+/LTfdfIusWL4UzPtl48YNsmrNWhm/mlVTJFAqhJrSU6bVKHlQo+aNzhcX/rJ1+3bp73/Hmgj0T8CqZ52kJTVT2JWj+BGPEd6b+4BefdBZdSIyap/MqS1dhbrMzM5AywmNNHTUcCSh5xUHNlyrVdREZueKfrVWoY+qhrnYQUBQSPiiQEob9CmEi92eAYK8GHRIj+AD81FtccWUAHv4VoBkd3QNtDQVEg3Mhr5gGFOIhgwODsqmWzdJAvsB39RwdpKlvd2yetVqGRkZEe68AwMDMnppFFEViwqndMNwThytQ/APtrkIt4xYjO0ETM3zeBLBeeq9P7wLmkXVtCpPNWCEUPtXKcyX8Q8jTTMKwYkxj8sNIdAXEGEb72f6weDG9Wvli09+Xo4dOybJZFLu2HGH9B04IJdHL0oylRa86skLLzwvO++4U9ra2qAxaI26AhiWNGxS+/ZRJYL++aEhOXzoLawo7J+8OYXKZFIazPkEc0mCFE2yUYgax0MzQlImIBIQ4sXav//oZdm5Y7ts3rwFjleRV155RQ4fOYJ9wRy2Itgjstm8vPrqT9XsyJDnGsPIMG8CUSbEZQwiGo9jVWgYlICd/zuxmeOJTccwR1IBPF7/ATw1zkTgtE+VFNIyOjDUvr7vdRm+NC4z2JFHhwelBbszzYCJlhmFj4QjfBsjnQVIqD22IAppOzJtse0U9gMp0PD/aDZjDA0I4jedmHFBTYi+QBYkTAH4scTDoYikcEzAVZ/eViRSLRKCYLRpPTtbc6F9q+aboEhDicIHLD0om/pWMciLA4LxzHkGghBB0i4doxaGvf16MiuAAM1bBwoBcqSrRM0KBGVDkzsnDYMrpvGAoSNgDrrKB1+mCYSYtK5EWVk4HPXr840gxGAScyOozsI8DcEkpEpqOnFgPnoEVkDkaTVjGWbaWuWBbR+V3hUrJYdjRHtbu5w5fcqYhYY+vNRDCTz40awC/wnoMNLxVoPH8wAehVy4EmwnaCqfMFRwbQywmDZ2mjNYsJGpvWMQbVdnWgFgs4xMiURc/vTTD0ok2S657BTu8yKy8bYtPhzY6T/ytoKg8B/58AbZvmMHiIfV0XHFrjd7POPz3fr84DkZOnfWsuD6ES5BmUyRB02Ujg+7tcxRlAqzUKeQ9AGjDt0w6bQ0DbOBBWcXHs5Wr1uHY18Kx+hxXK0XAaYshbk5p6tnqfpEHZcBixYtknvuvV+iibRU677g6kifBuKih2OnC6HXbfiIv6izC3dNePcmCHx0l2bJ4rWQAZB9eKxyiRxVlYCiW+QmCkHGGicw8mgiNZvYjhcVH5p3+JuAnmWgbfoM6fGtaWLssmRgUlO5aRWOY2hOwY0eTQer67swn7b2DhkfHZEINzbiAS/6GoipECyQPYUzfQGWIAcwTMO7R7XpA9is5lX73NbBRMsATjKej2NEfsrp7OrSa0dqhMcLdWLYfgnXMQSQz+dlZqYA0DxWmFU05yFqsQGSuPQKxfADSUHnh6EEnIRUTaovxWt4WoFYocaRTCcooe74upuHwmVEO/tmHwplDfDAfBgJuBr0dpHRC+dVs1hun3dHNBmeWebmZmQKZhVB7OcqXBgZgqMSMGRCzMQYPzhO8GVoOpdzRofO4h0Ab3GExz2aq65lflH7ePSsDNtj2TzIKASrEBvzo9FYnhQ0jEbisRF6Ne1RHcuEAKXLmJ6H4x49tF82btriwGQwyseqZJ1jB/r0IBfD1QfP/O8dOQBT6sD5JgZ7NYczMgFPfePLXbsKHgLmcTZTUCQFpkADAZBjPjSnoIGaysQwA8vXjTWeSAxxtgoQS6WOR8LRCi5qo/wxAYuE8SRMbXJCVMYvjkDLY9K+qMPhFfvUxLg6GcEbm8RVClYin5tSE1Hm5EA6mvC7FzY+vvxwPLGxD0WUWSG/ZoVtHAXQQAL8BI9uvnTikiEh6fb2fhSNACs3dp0du3DhZD53bTPsGzZGskYIJY56FGce/i42MXZJmYcQVXh7QMr86NKiLZYIqdDKFVTI0AIz26hCto3oZH9zjCnpcVyZ4EutSQGZkWDnpjNt412LO98lFXqRs+ehh6qZtra9qZY03sKMXdIEtKymgFmwO55z4rhx4BPBNSL9QCMJhcBDbMx5MNNzPWKdi4ddKqgWyBaJ4KF5s+EhZ5krEayGDuEqmKRCYgGSLRnpWNz1ixe/+eQEeoJoKk6ypf0lhLhzcDq3GWnUGy0TUCC44OzDPCCtwgJRAMIAYS+UQEWwSCgsKFC22/FGEjOOY5ksXzMxWDJYD5h2di/JdXS2f8dStHFM9jg/+rvHs+2LF3+lo7MbF6R0AsucjDBaNxzLFFULQPHgSwfYCnvZZBxPwZsG7Vfg8CsTfSwP482GjhpaMIG5SZjhdC3pdXqWLX92778+dUqAmT28xEShD9ke9/SRbwxsu++TVdC/fx47LVTBP/SR94K8KQi1qN0KjpR0HISnUM2+YEhApzk/6LC0UVVU/NIHXzQ7LH1XT6+7bv2G55fFu589enQbJuzRSVYAEurDs8c9dfTpt944fGLGDUfuwpEhWqtUyA599kFm6gRIAZSOLRN40IspmjjGjDV9HA/Nk54KipymiToxKz391wKGUp4CYm7v8pXeyjVrvxWJTP/VD7/9N1WRXRjZh6e5AlrG1y5n//5nQq/99AeH73zgwcMt6XQvXvVWgkMIcd7BanBVVDfMyRpAaG7aDn7aBhTNsQjDKKMf87EjYxwfCso56IMfMkcDt1gkuD38MJ5ocToWdzqr1q1/d2lP71cHR45+99I7M/XcfZs8Of0dakGTggkqyJ1du3a5lxOJ0NC+fY2PP/LZdFv3sp3FYun+YmH+VvyK04vfjVvw7wUQCLu2AqMuVQglCosjQPypQ5IkwWkF49XzuSJoo2Xg0XdJjqrj5b+BHXY+lkhMptMtp+PJ5O8b5dL+k2/+PLtkyRanWh2u9/evhvSv4jGJApBoIBHreO/dHMqm06HeWmtkenpW+3o23tSaiic6a56/yK9XU1gHHJoaFR7RsARRDMJZ0EDD5Q1utUjVC+PGHwjdEo5ueG2qJyFqBEJCII83GDzlhbE0Lna5HBQ/jxBcwC9Z05NXx+emKhOVZbJUrrUVvMzkpJdOp/2+vsVgdV2A/wYkOsVaeiL6JAAAAABJRU5ErkJggg==";
    const ICON_LIGHT_DATA_URL = "data:image/png;base64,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";
    const SLATE_I18N = (() => {
      const zh = {"app.title":"项目进度","app.description":"项目目标、任务进展、测试验收与待修问题","workspace.fallbackName":"当前项目","common.edit":"编辑","common.cancel":"取消","common.save":"保存","common.close":"关闭","common.dismiss":"知道了","common.collapse":"收起","common.expand":"展开","common.tbd":"待定","common.itemCount":"{count} 项","common.manualOverride":"手动调整","common.restoreSessionReport":"恢复会话汇报","header.refresh":"刷新","header.refreshing":"刷新中…","header.refreshed":"已刷新","header.refreshedNotice":"已刷新（{time}）","header.localeToggle":"中 / EN","header.localeToggleLabel":"切换为英文界面","header.copySummary":"复制摘要","header.copySummaryTitle":"复制 Markdown 格式的交付摘要","header.copiedSummary":"已复制交付摘要","header.copyFallbackTitle":"剪贴板不可用，请手动复制下方 Markdown 摘要：","header.waitingForReport":"等待会话汇报","header.updatedAt":"更新于 {time}","header.reconnecting":"实时连接已断开，正在重连…","goal.sectionTitle":"项目目标","goal.empty":"还没有设置项目目标","goal.emptyCriteria":"暂无验收标准，可点击「编辑」补充","goal.editorTitle":"编辑项目目标","goal.label":"项目目标","goal.placeholder":"一句话说明项目要达成的业务目标","goal.criteriaLabel":"验收标准（每行一条）","goal.criteriaPlaceholder":"例如：顾客能下单并正确扣减库存","goal.editorNote":"手动修改后，后续会话汇报不会覆盖目标和验收标准","goal.save":"保存目标","bootstrap.desc":"尚未记录项目进度。日常开发与测试会话会自动汇报，也可立即初始化当前工作区：","bootstrap.gitBranch":"分支 {branch}","bootstrap.gitTag":"标签 {tag}","bootstrap.gitDirty":"{count} 处未提交改动","bootstrap.gitLatestCommit":"最近提交：{sha} {subject}","bootstrap.historySessions":"已有 {count} 个历史会话","bootstrap.expandMoreSessions":"展开其余 {count} 个","bootstrap.quickInit":"快速初始化","bootstrap.quickInitializing":"初始化中…","bootstrap.manualGoal":"手动填写目标","bootstrap.initStarted":"已发起快速初始化，正在读取项目概览…","summary.ariaLabel":"任务概况","summary.inProgress":"进行中","summary.awaitingAcceptance":"待验收","summary.openIssues":"待修问题","focus.title":"优先处理","focus.failedSeverity":"失败","focus.viewCheck":"查看检查 →","focus.viewIssue":"查看问题 →","latest.title":"最近通过","latest.userConfirmedFallback":"已由用户确认验收通过","latest.evidenceFallback":"已有通过证据","tasks.sectionTitle":"任务","tasks.empty":"还没有会话汇报任务","tasks.emptyFiltered":"当前筛选下暂无任务","tasks.newTaskBtn":"+ 新建任务","tasks.createFormTitle":"新建任务","tasks.createSubmit":"创建任务","tasks.createAndDispatch":"创建并派发","tasks.creatingAndDispatching":"派发中…","tasks.titleRequired":"请输入任务标题","tasks.filter.ariaLabel":"筛选任务","tasks.filter.active":"待处理","tasks.filter.all":"全部","tasks.filter.verified":"已验收","tasks.verifiedGroup":"已验收任务 ({count})","tasks.archivedGroup":"已归档任务 ({count})","task.status.verified":"已验收","task.status.failed":"验收未通过","task.status.awaitingAcceptance":"待验收","task.status.blocked":"阻塞中","task.status.planned":"待开始","task.status.inProgress":"进行中","task.running":"运行中","task.manualBadge":"手动创建","task.archivedBadge":"已归档","task.nextDeliverableShort":"下一交付","task.openSessionTitle":"打开会话 {label}","task.sessionUnavailableTitle":"来源会话 {label} {reason}，无法跳转","task.noSessionTitle":"尚未关联会话","task.noSessionNotice":"该任务为手动创建，尚未关联会话；在会话中继续推进后将自动关联。","task.action.dispatch":"派发任务","task.action.dispatching":"正在派发…","task.dispatch.targetLabel":"派发到会话","task.dispatch.newSession":"新建会话","task.dispatch.currentSession":"当前会话 · {title}","task.dispatch.confirm":"确认派发","task.dispatchStarted":"已创建执行会话，正在打开…","task.dispatchSentCurrent":"已派发到当前会话","task.dispatchSentExisting":"已派发到所选会话，正在打开…","task.action.edit":"编辑任务","task.action.complete":"标记完成","task.action.reopen":"恢复进行","task.action.verify":"验收通过","task.action.archive":"归档","task.action.unarchive":"取消归档","task.action.delete":"删除任务","task.action.confirmDelete":"确认删除","task.editorTitle":"调整任务","task.field.title":"任务标题","task.field.titlePlaceholder":"输入清晰的任务标题","task.field.progressEstimate":"单项预估进度","task.field.priority":"优先级","task.field.nextDeliverable":"下一交付物","task.field.nextDeliverablePlaceholder":"例如：完成接口联调并通过测试","task.editorNote":"手动调整后，后续会话汇报不会覆盖以上字段；可随时恢复会话汇报","task.save":"保存调整","observed.sectionTitle":"最近实测（未归档）","observed.passed":"实测通过","observed.failed":"实测失败","observed.exitCode":"退出码 {code}","observed.exitUnknown":"退出码未知","observed.linkToTask":"关联到任务","observed.selectTaskPlaceholder":"选择目标任务…","observed.noActiveTasks":"暂无可关联任务，请先新建或汇报任务","observed.confirmLink":"确认关联","observed.viewOutput":"查看输出","observed.dismiss":"忽略","checks.sectionTitle":"验收记录","checks.empty":"还没有验收记录","checks.noSummary":"无详细输出","checks.exitCode":"退出码：{code}","checks.delete":"删除记录","checks.confirmDelete":"确认删除","check.state.passed":"已通过","check.state.confirmed":"已确认","check.state.failed":"未通过","check.state.running":"验收中","check.state.todo":"未检查","output.viewFull":"查看完整输出","output.hide":"收起","output.loading":"正在读取完整输出…","output.copy":"复制输出","output.copied":"已复制","output.copyFailed":"复制失败，请手动选中文本复制","output.truncated":"输出超过 64 KiB，仅显示前段内容（共 {bytes} 字节）。","output.missing":"完整输出文件已清理或不可用。","output.empty":"（输出为空）","output.loadFailed":"读取完整输出失败：{message}","output.viewerAriaLabel":"完整命令输出","issues.sectionTitle":"待修问题","issues.openCount":"{count} 个未解决","issues.statusResolved":"已解决","issues.details":"详情","issues.noDetail":"无补充说明","issues.linkedTask":"任务：{title}","issues.reopen":"重新打开","issues.resolve":"标记已解决","issues.delete":"删除问题","issues.confirmDelete":"确认删除","issues.empty":"目前没有待修问题","fix.action":"新建会话修复","fix.dispatching":"正在创建修复会话…","fix.started":"已创建修复会话，正在打开…","activity.sectionTitle":"最近动态","activity.event.goal_updated":"你更新了项目目标与验收标准","activity.event.goal_restored":"已恢复项目目标与验收标准的会话汇报值","activity.event.task_created":"你新建了任务「{title}」","activity.event.task_updated":"{prefix}你手动调整了「{title}」","activity.event.task_restored":"{prefix}已恢复「{title}」的会话汇报","activity.event.task_completed":"{prefix}你标记「{title}」已完成工作","activity.event.task_verified":"{prefix}你确认「{title}」验收通过","activity.event.task_archived":"{prefix}你归档了已验收任务「{title}」","activity.event.task_unarchived":"{prefix}你取消归档了任务「{title}」","activity.event.task_deleted":"{prefix}你删除了任务「{title}」","activity.event.task_dispatched":"{prefix}已将任务「{title}」派发至新会话","activity.event.task_dispatched_existing":"{prefix}已将任务「{title}」派发至已有会话","activity.event.check_deleted":"{prefix}你删除了验收记录「{title}」","activity.event.issue_resolved":"{prefix}问题「{title}」已标记为已解决","activity.event.issue_reopened":"{prefix}问题「{title}」已标记为待修","activity.event.issue_deleted":"{prefix}你删除了问题「{title}」","activity.event.observed_attached":"{prefix}将实测「{checkTitle}」关联到「{taskTitle}」","activity.event.session_reported_default":"{prefix}更新「{title}」","activity.event.session_reported":"{prefix}{summary}","session.unnamed":"会话 {label}","session.fallbackLabel":"对应会话","session.reasonArchived":"已归档","session.reasonMissing":"已删除或不存在","session.badgeArchived":"会话已归档","session.badgeDeleted":"会话已删除","session.statusArchivedShort":"已归档","session.statusDeletedShort":"已删除","session.openSource":"打开来源会话 {label}","session.sourceUnavailable":"来源会话 {label}（{reason}）","nav.sessionUnavailable":"会话 {label} {reason}，无法跳转。","nav.sessionUnavailableWithDelete":"会话 {label} {reason}，无法跳转；如不再需要，可点击该任务下的「删除任务」移除。","error.requestFailedHttp":"请求失败 ({endpoint}): HTTP {status}","error.requestFailed":"请求失败 ({endpoint})","export.title":"项目交付摘要","export.workspaceLabel":"工作区","export.updatedAtLabel":"更新时间","export.notUpdated":"尚未更新","export.section.goal":"项目目标","export.goalEmpty":"未设置","export.section.criteria":"验收标准","export.criteriaEmpty":"暂无验收标准","export.section.tasks":"任务与验收结果","export.tasksEmpty":"暂无任务记录","export.col.task":"任务","export.col.priority":"优先级","export.col.status":"状态","export.col.evidence":"验证依据","export.archivedTag":"已归档","export.evidence.verifiedWithCmd":"实测通过 [{command} · exit {exitCode}]","export.evidence.verifiedNoCmd":"实测通过","export.evidence.manualConfirmed":"人工确认","export.evidence.failedWithCmd":"未通过 [{command} · exit {exitCode}]","export.evidence.failedNoCmd":"未通过","export.evidence.awaiting":"待验收","export.evidence.running":"验收中","export.section.issues":"待修问题","export.issuesEmpty":"暂无问题记录","export.issuesOpenHeading":"未解决","export.issuesResolvedHeading":"已解决","export.issuesNoneOpen":"无未解决问题","export.issuesNoneResolved":"无已解决问题"};
      const en = {"app.title":"Project Progress","app.description":"Project goal, task progress, verification checks, and open issues","workspace.fallbackName":"Current project","common.edit":"Edit","common.cancel":"Cancel","common.save":"Save","common.close":"Close","common.dismiss":"Dismiss","common.collapse":"Collapse","common.expand":"Expand","common.tbd":"TBD","common.itemCount":"{count} total","common.manualOverride":"Manual override","common.restoreSessionReport":"Restore session report","header.refresh":"Refresh","header.refreshing":"Refreshing…","header.refreshed":"Refreshed","header.refreshedNotice":"Refreshed ({time})","header.localeToggle":"中 / EN","header.localeToggleLabel":"Switch to Chinese","header.copySummary":"Copy summary","header.copySummaryTitle":"Copy delivery summary as Markdown","header.copiedSummary":"Delivery summary copied","header.copyFallbackTitle":"Clipboard unavailable. Copy the Markdown summary below:","header.waitingForReport":"Waiting for session report","header.updatedAt":"Updated {time}","header.reconnecting":"Live updates disconnected, reconnecting…","goal.sectionTitle":"Project Goal","goal.empty":"No project goal set yet","goal.emptyCriteria":"No acceptance criteria yet. Click Edit to add.","goal.editorTitle":"Edit project goal","goal.label":"Project goal","goal.placeholder":"Summarize the project goal in one sentence","goal.criteriaLabel":"Acceptance criteria (one per line)","goal.criteriaPlaceholder":"e.g., Customers can place orders and inventory updates accurately","goal.editorNote":"Manual edits stay protected from later session reports until restored.","goal.save":"Save goal","bootstrap.desc":"No project progress recorded yet. Development and testing sessions report automatically, or initialize this workspace now:","bootstrap.gitBranch":"Branch {branch}","bootstrap.gitTag":"Tag {tag}","bootstrap.gitDirty":"{count} uncommitted","bootstrap.gitLatestCommit":"Latest commit: {sha} {subject}","bootstrap.historySessions":"Past sessions ({count})","bootstrap.expandMoreSessions":"Show {count} more","bootstrap.quickInit":"Quick init","bootstrap.quickInitializing":"Initializing…","bootstrap.manualGoal":"Set goal manually","bootstrap.initStarted":"Quick initialization started; reading workspace overview…","summary.ariaLabel":"Task overview","summary.inProgress":"In progress","summary.awaitingAcceptance":"Awaiting acceptance","summary.openIssues":"Open issues","focus.title":"Priority Focus","focus.failedSeverity":"Failed","focus.viewCheck":"View check →","focus.viewIssue":"View issue →","latest.title":"Recently Verified","latest.userConfirmedFallback":"Manually confirmed","latest.evidenceFallback":"Verified with test evidence","tasks.sectionTitle":"Tasks","tasks.empty":"No tasks recorded yet","tasks.emptyFiltered":"No tasks match this filter","tasks.newTaskBtn":"+ New task","tasks.createFormTitle":"New task","tasks.createSubmit":"Create task","tasks.createAndDispatch":"Create & start","tasks.creatingAndDispatching":"Starting…","tasks.titleRequired":"Task title is required","tasks.filter.ariaLabel":"Filter tasks","tasks.filter.active":"Active","tasks.filter.all":"All","tasks.filter.verified":"Verified","tasks.verifiedGroup":"Verified tasks ({count})","tasks.archivedGroup":"Archived tasks ({count})","task.status.verified":"Verified","task.status.failed":"Verification failed","task.status.awaitingAcceptance":"Awaiting acceptance","task.status.blocked":"Blocked","task.status.planned":"Planned","task.status.inProgress":"In progress","task.running":"Running","task.manualBadge":"Manual","task.archivedBadge":"Archived","task.nextDeliverableShort":"Next","task.openSessionTitle":"Open session {label}","task.sessionUnavailableTitle":"Source session {label} is {reason}; cannot navigate","task.noSessionTitle":"No linked session yet","task.noSessionNotice":"This task was created manually and has no linked session yet; it links automatically once a session reports on it.","task.action.dispatch":"Dispatch","task.action.dispatching":"Dispatching…","task.dispatch.targetLabel":"Target session","task.dispatch.newSession":"New session","task.dispatch.currentSession":"Current session · {title}","task.dispatch.confirm":"Confirm dispatch","task.dispatchStarted":"Task session created; opening…","task.dispatchSentCurrent":"Task dispatched to current session","task.dispatchSentExisting":"Task dispatched to selected session; opening…","task.action.edit":"Edit","task.action.complete":"Mark done","task.action.reopen":"Reopen","task.action.verify":"Mark verified","task.action.archive":"Archive","task.action.unarchive":"Unarchive","task.action.delete":"Delete","task.action.confirmDelete":"Confirm delete","task.editorTitle":"Edit task","task.field.title":"Task title","task.field.titlePlaceholder":"Enter a concise task title","task.field.progressEstimate":"Task progress estimate","task.field.priority":"Priority","task.field.nextDeliverable":"Next deliverable","task.field.nextDeliverablePlaceholder":"e.g., Complete checkout endpoint and pass tests","task.editorNote":"Manual adjustments stay protected from later session reports until restored.","task.save":"Save changes","observed.sectionTitle":"Recent checks (unlinked)","observed.passed":"Passed","observed.failed":"Failed","observed.exitCode":"exit {code}","observed.exitUnknown":"exit unknown","observed.linkToTask":"Link to task","observed.selectTaskPlaceholder":"Select a task…","observed.noActiveTasks":"No active tasks yet. Create or report a task first.","observed.confirmLink":"Confirm link","observed.viewOutput":"View output","observed.dismiss":"Dismiss","checks.sectionTitle":"Verification Checks","checks.empty":"No verification checks yet","checks.noSummary":"No output summary","checks.exitCode":"Exit code: {code}","checks.delete":"Delete record","checks.confirmDelete":"Confirm delete","check.state.passed":"Verified","check.state.confirmed":"Manually confirmed","check.state.failed":"Failed","check.state.running":"Running","check.state.todo":"Not run","output.viewFull":"View full output","output.hide":"Hide","output.loading":"Loading full output…","output.copy":"Copy output","output.copied":"Copied","output.copyFailed":"Copy failed; select the output text manually","output.truncated":"Output exceeds 64 KiB; showing the leading portion ({bytes} bytes total).","output.missing":"Full output file is no longer available.","output.empty":"(empty output)","output.loadFailed":"Failed to load output: {message}","output.viewerAriaLabel":"Full command output","issues.sectionTitle":"Issues","issues.openCount":"{count} open","issues.statusResolved":"Resolved","issues.details":"Details","issues.noDetail":"No additional details","issues.linkedTask":"Task: {title}","issues.reopen":"Reopen","issues.resolve":"Mark resolved","issues.delete":"Delete issue","issues.confirmDelete":"Confirm delete","issues.empty":"No issues recorded","fix.action":"Fix in new session","fix.dispatching":"Starting fix session…","fix.started":"Fix session created; opening…","activity.sectionTitle":"Recent Activity","activity.event.goal_updated":"Updated project goal and acceptance criteria","activity.event.goal_restored":"Restored session-reported goal and acceptance criteria","activity.event.task_created":"Created task \"{title}\"","activity.event.task_updated":"{prefix}Manually updated \"{title}\"","activity.event.task_restored":"{prefix}Restored session report for \"{title}\"","activity.event.task_completed":"{prefix}Marked \"{title}\" as completed","activity.event.task_verified":"{prefix}Confirmed acceptance for \"{title}\"","activity.event.task_archived":"{prefix}Archived verified task \"{title}\"","activity.event.task_unarchived":"{prefix}Unarchived task \"{title}\"","activity.event.task_deleted":"{prefix}Deleted task \"{title}\"","activity.event.task_dispatched":"{prefix}Dispatched task \"{title}\" to a new session","activity.event.task_dispatched_existing":"{prefix}Dispatched task \"{title}\" to existing session","activity.event.check_deleted":"{prefix}Deleted check \"{title}\"","activity.event.issue_resolved":"{prefix}Marked issue \"{title}\" as resolved","activity.event.issue_reopened":"{prefix}Reopened issue \"{title}\"","activity.event.issue_deleted":"{prefix}Deleted issue \"{title}\"","activity.event.observed_attached":"{prefix}Linked observed check \"{checkTitle}\" to \"{taskTitle}\"","activity.event.session_reported_default":"{prefix}Updated \"{title}\"","activity.event.session_reported":"{prefix}{summary}","session.unnamed":"Session {label}","session.fallbackLabel":"the linked session","session.reasonArchived":"archived","session.reasonMissing":"deleted or unavailable","session.badgeArchived":"Session archived","session.badgeDeleted":"Session deleted","session.statusArchivedShort":"archived","session.statusDeletedShort":"deleted","session.openSource":"Open source session {label}","session.sourceUnavailable":"Source session {label} ({reason})","nav.sessionUnavailable":"Session {label} is {reason} and cannot be opened.","nav.sessionUnavailableWithDelete":"Session {label} is {reason} and cannot be opened. If no longer needed, use Delete on this task.","error.requestFailedHttp":"Request failed ({endpoint}): HTTP {status}","error.requestFailed":"Request failed ({endpoint})","export.title":"Project Delivery Summary","export.workspaceLabel":"Workspace","export.updatedAtLabel":"Updated","export.notUpdated":"Not yet updated","export.section.goal":"Project Goal","export.goalEmpty":"Not set","export.section.criteria":"Acceptance Criteria","export.criteriaEmpty":"No acceptance criteria recorded.","export.section.tasks":"Tasks & Verification","export.tasksEmpty":"No tasks recorded.","export.col.task":"Task","export.col.priority":"Priority","export.col.status":"Status","export.col.evidence":"Verification Evidence","export.archivedTag":"Archived","export.evidence.verifiedWithCmd":"Verified [{command} · exit {exitCode}]","export.evidence.verifiedNoCmd":"Verified (evidence)","export.evidence.manualConfirmed":"Manually confirmed","export.evidence.failedWithCmd":"Failed [{command} · exit {exitCode}]","export.evidence.failedNoCmd":"Failed","export.evidence.awaiting":"Awaiting acceptance","export.evidence.running":"Running check","export.section.issues":"Issues","export.issuesEmpty":"No issues recorded.","export.issuesOpenHeading":"Open","export.issuesResolvedHeading":"Resolved","export.issuesNoneOpen":"No open issues.","export.issuesNoneResolved":"No resolved issues."};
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
    const SLATE_EXPORT = (() => {
      const { createTranslator, normalizeLocale } = SLATE_I18N;
      function sanitizeLocalPaths(text) {
        return String(text ?? '')
          .replace(/(^|[\s"'`(=,:;[\]]|file:\/\/)\/(?:Users|home)\/[^/\s"'`),;:\]]+/g, '$1~')
          .replace(/(^|[\s"'`(=,:;[\]]|file:\/\/\/?)[A-Za-z]:\\Users\\[^\\\s"'`),;:\]]+/gi, '$1~')
          .replace(/(^|[\s"'`(=,:;[\]]|file:\/\/\/?)[A-Za-z]:\/Users\/[^/\s"'`),;:\]]+/gi, '$1~');
      }

      function safeWorkspaceName(workspacePath, fallback) {
        const raw = String(workspacePath || '').trim().replace(/[/\\]+$/, '');
        if (!raw) return fallback;
        if (/^\/(?:Users|home)\/[^/]+$/i.test(raw) || /^[A-Za-z]:[/\\]Users[/\\][^/\\]+$/i.test(raw)) {
          return '~';
        }
        const parts = raw.split(/[/\\]/).filter(Boolean);
        return parts.at(-1) || fallback;
      }

      function escapeTableCell(value) {
        return sanitizeLocalPaths(value)
          .replace(/\r?\n+/g, ' ')
          .replace(/\|/g, '\\|')
          .replace(/\s+/g, ' ')
          .trim();
      }

      function formatUpdatedTimestamp(updatedAt, notUpdatedText) {
        if (!updatedAt) return notUpdatedText;
        const parsed = new Date(updatedAt);
        if (!Number.isNaN(parsed.getTime())) {
          return `${parsed.toISOString().slice(0, 16).replace('T', ' ')} UTC`;
        }
        return sanitizeLocalPaths(String(updatedAt)).trim() || notUpdatedText;
      }

      function deriveTaskState(task, taskChecks) {
        const hasFailedCheck = typeof task.hasFailedCheck === 'boolean'
          ? task.hasFailedCheck
          : taskChecks.some((check) => check.state === 'failed');
        const hasEvidencePass = taskChecks.some(
          (check) => check.state === 'passed' && check.verifiedBy === 'evidence'
        );
        const verified = typeof task.verified === 'boolean'
          ? task.verified
          : Boolean(task.userVerified || (hasEvidencePass && !hasFailedCheck));
        const verifiedBy = task.verifiedBy !== undefined
          ? task.verifiedBy
          : (task.userVerified ? 'user' : (hasEvidencePass && !hasFailedCheck ? 'evidence' : null));
        return { verified, verifiedBy, hasFailedCheck };
      }

      function formatTaskStatus(task, state, t) {
        if (state.verified) return t('task.status.verified');
        if (state.hasFailedCheck) return t('task.status.failed');
        if (task.workStatus === 'done') return t('task.status.awaitingAcceptance');
        if (task.workStatus === 'blocked') return t('task.status.blocked');
        if (task.workStatus === 'planned') return t('task.status.planned');
        return t('task.status.inProgress');
      }

      function formatTaskEvidence(state, taskChecks, t) {
        const passedEvidenceChecks = taskChecks.filter(
          (check) => check.state === 'passed' && check.verifiedBy === 'evidence'
        );
        const latestEvidencePass = passedEvidenceChecks.at(-1) || null;
        const latestPassedAny = taskChecks.filter((check) => check.state === 'passed').at(-1) || null;
        const latestFailed = taskChecks.filter((check) => check.state === 'failed').at(-1) || null;
        const latestRunning = taskChecks.filter((check) => check.state === 'running').at(-1) || null;

        if (state.verified) {
          if (state.verifiedBy === 'user') {
            return t('export.evidence.manualConfirmed');
          }
          const check = latestEvidencePass || latestPassedAny;
          if (check?.command) {
            const exitCode = check.exitCode !== undefined && check.exitCode !== null ? check.exitCode : 0;
            return t('export.evidence.verifiedWithCmd', {
              command: sanitizeLocalPaths(check.command).trim(),
              exitCode,
            });
          }
          return t('export.evidence.verifiedNoCmd');
        }

        if (state.hasFailedCheck || latestFailed) {
          if (latestFailed?.command) {
            const exitCode =
              latestFailed.exitCode !== undefined && latestFailed.exitCode !== null
                ? latestFailed.exitCode
                : '?';
            return t('export.evidence.failedWithCmd', {
              command: sanitizeLocalPaths(latestFailed.command).trim(),
              exitCode,
            });
          }
          return t('export.evidence.failedNoCmd');
        }

        if (latestRunning) {
          return t('export.evidence.running');
        }

        return t('export.evidence.awaiting');
      }

      function collectOrderedTasks(view) {
        const source = Array.isArray(view?.tasks)
          ? view.tasks
          : [...(Array.isArray(view?.activeTasks) ? view.activeTasks : []), ...(Array.isArray(view?.archivedTasks) ? view.archivedTasks : [])];

        const active = [];
        const archived = [];
        for (const task of source) {
          if (!task || typeof task !== 'object') continue;
          if (task.archived) {
            archived.push(task);
          } else {
            active.push(task);
          }
        }
        return [...active, ...archived];
      }

      /**
       * Format a project view into a clean, trustworthy Markdown delivery summary.
       * Zero Node dependencies so it can be shared directly between Host/tests and Client bundle.
       *
       * Hard constraints (FR-16 / AC-15):
       * - Never includes project total completion percentage.
       * - Never leaks local user home directory absolute paths.
       * - Clearly distinguishes shell-verified evidence (`exit 0`) vs manual confirmation vs failed vs awaiting acceptance.
       *
       * @param {object} view
       * @param {string} [locale]
       * @returns {string}
       */
      function formatDeliveryMarkdown(view, locale = 'zh') {
        const lang = normalizeLocale(locale) || 'zh';
        const t = createTranslator(lang);
        const safeView = view && typeof view === 'object' ? view : {};

        const workspaceName = safeWorkspaceName(safeView.workspacePath, t('workspace.fallbackName'));
        const updatedText = formatUpdatedTimestamp(safeView.updatedAt, t('export.notUpdated'));
        const goalText = typeof safeView.goal === 'string' && safeView.goal.trim()
          ? sanitizeLocalPaths(safeView.goal).trim()
          : t('export.goalEmpty');
        const criteria = Array.isArray(safeView.acceptanceCriteria)
          ? safeView.acceptanceCriteria.map((item) => sanitizeLocalPaths(item).trim()).filter(Boolean)
          : [];
        const tasks = collectOrderedTasks(safeView);
        const checks = Array.isArray(safeView.checks) ? safeView.checks : [];
        const issues = Array.isArray(safeView.issues) ? safeView.issues : [];

        const lines = [];
        lines.push(`# ${t('export.title')} · ${workspaceName}`);
        lines.push('');
        lines.push(`- **${t('export.workspaceLabel')}**: ${workspaceName}`);
        lines.push(`- **${t('export.updatedAtLabel')}**: ${updatedText}`);
        lines.push('');

        lines.push(`## ${t('export.section.goal')}`);
        lines.push('');
        lines.push(goalText);
        lines.push('');

        lines.push(`## ${t('export.section.criteria')}`);
        lines.push('');
        if (criteria.length > 0) {
          for (const item of criteria) {
            lines.push(`- ${item}`);
          }
        } else {
          lines.push(t('export.criteriaEmpty'));
        }
        lines.push('');

        lines.push(`## ${t('export.section.tasks')}`);
        lines.push('');
        if (tasks.length > 0) {
          lines.push(
            `| ${t('export.col.task')} | ${t('export.col.priority')} | ${t('export.col.status')} | ${t('export.col.evidence')} |`
          );
          lines.push('| --- | --- | --- | --- |');
          for (const task of tasks) {
            const taskChecks = checks.filter((check) => check && check.taskId === task.id);
            const state = deriveTaskState(task, taskChecks);
            const rawTitle = task.title || t('common.tbd');
            const displayTitle = task.archived
              ? `${rawTitle} (${t('export.archivedTag')})`
              : rawTitle;
            const priority = task.priority || 'P1';
            const statusText = formatTaskStatus(task, state, t);
            const evidenceText = formatTaskEvidence(state, taskChecks, t);
            lines.push(
              `| ${escapeTableCell(displayTitle)} | ${escapeTableCell(priority)} | ${escapeTableCell(statusText)} | ${escapeTableCell(evidenceText)} |`
            );
          }
        } else {
          lines.push(t('export.tasksEmpty'));
        }
        lines.push('');

        lines.push(`## ${t('export.section.issues')}`);
        lines.push('');
        if (issues.length === 0) {
          lines.push(t('export.issuesEmpty'));
        } else {
          const openIssues = issues.filter((issue) => issue && issue.status !== 'resolved');
          const resolvedIssues = issues.filter((issue) => issue && issue.status === 'resolved');

          lines.push(`### ${t('export.issuesOpenHeading')} (${openIssues.length})`);
          lines.push('');
          if (openIssues.length === 0) {
            lines.push(`- ${t('export.issuesNoneOpen')}`);
          } else {
            for (const issue of openIssues) {
              const sev = issue.severity || 'P1';
              const title = sanitizeLocalPaths(issue.title || t('common.tbd')).replace(/\r?\n+/g, ' ').trim();
              const detail = sanitizeLocalPaths(issue.detail || '').replace(/\r?\n+/g, ' ').trim();
              lines.push(`- [${sev}] ${title}${detail ? ` — ${detail}` : ''}`);
            }
          }
          lines.push('');

          lines.push(`### ${t('export.issuesResolvedHeading')} (${resolvedIssues.length})`);
          lines.push('');
          if (resolvedIssues.length === 0) {
            lines.push(`- ${t('export.issuesNoneResolved')}`);
          } else {
            for (const issue of resolvedIssues) {
              const sev = issue.severity || 'P1';
              const title = sanitizeLocalPaths(issue.title || t('common.tbd')).replace(/\r?\n+/g, ' ').trim();
              const detail = sanitizeLocalPaths(issue.detail || '').replace(/\r?\n+/g, ' ').trim();
              lines.push(`- [${sev}] ${title}${detail ? ` — ${detail}` : ''}`);
            }
          }
        }

        lines.push('');
        return lines.join('\n');
      }
      return { formatDeliveryMarkdown };
    })();
const React = require('react');
const h = React.createElement;
const { useCallback, useEffect, useMemo, useRef, useState } = React;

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
const COPY_FEEDBACK_MS = 2500;

const EMPTY_VIEW = {
  id: '',
  workspacePath: '',
  goal: '',
  acceptanceCriteria: [],
  manualOverrides: { goal: false, acceptanceCriteria: false },
  hasGoalOverride: false,
  tasks: [],
  activeTasks: [],
  archivedTasks: [],
  checks: [],
  issues: [],
  observedExecutions: [],
  activity: [],
  activityEntries: [],
  summary: {
    inProgressCount: 0,
    awaitingAcceptanceCount: 0,
    openIssuesCount: 0,
    verifiedCount: 0,
    archivedCount: 0,
    totalTasks: 0,
  },
  priorityItem: null,
  latestVerified: null,
  revision: 0,
  createdAt: null,
  updatedAt: null,
};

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

function writeStoredLocale(locale) {
  try {
    if (typeof localStorage !== 'undefined' && typeof localStorage.setItem === 'function') {
      localStorage.setItem(LOCALE_STORAGE_KEY, locale);
    }
  } catch {
    // Ignore storage write restrictions.
  }
}

async function copyTextToClipboard(text) {
  const value = String(text ?? '');
  try {
    if (
      typeof navigator !== 'undefined' &&
      navigator.clipboard &&
      typeof navigator.clipboard.writeText === 'function'
    ) {
      await navigator.clipboard.writeText(value);
      return true;
    }
  } catch {
    // Fall through to execCommand fallback below.
  }

  try {
    if (typeof document !== 'undefined' && document.body && typeof document.execCommand === 'function') {
      const ta = document.createElement('textarea');
      ta.value = value;
      ta.setAttribute('readonly', '');
      ta.style.position = 'fixed';
      ta.style.opacity = '0';
      ta.style.pointerEvents = 'none';
      document.body.appendChild(ta);
      ta.focus();
      ta.select();
      const copied = document.execCommand('copy');
      ta.remove();
      return Boolean(copied);
    }
  } catch {
    // Clipboard unavailable.
  }
  return false;
}

function escapeSelectorValue(value) {
  const str = String(value ?? '');
  if (typeof CSS !== 'undefined' && typeof CSS.escape === 'function') {
    return CSS.escape(str);
  }
  return str.replace(/["\\]/g, '\\$&');
}

function workspaceDisplayName(workspacePath, t) {
  const clean = String(workspacePath || '').replace(/[/\\]+$/, '');
  if (!clean) return t('workspace.fallbackName');
  const parts = clean.split(/[/\\]/).filter(Boolean);
  return parts.at(-1) || clean;
}

function formatSessionLabel(id) {
  const clean = String(id || '').replace(/^session-/, '').trim();
  return clean ? `#${clean.slice(0, 8)}` : '';
}

function workStatusText(task, t) {
  if (task.verified) return t('task.status.verified');
  if (task.hasFailedCheck) return t('task.status.failed');
  if (task.workStatus === 'done') return t('task.status.awaitingAcceptance');
  if (task.workStatus === 'blocked') return t('task.status.blocked');
  if (task.workStatus === 'planned') return t('task.status.planned');
  return t('task.status.inProgress');
}

function taskStateClass(task) {
  if (task.verified) return 'is-verified';
  if (task.hasFailedCheck) return 'is-failed';
  if (task.workStatus === 'blocked' || task.workStatus === 'done') return 'is-waiting';
  return '';
}

function checkGlyph(state) {
  if (state === 'passed') return '✓';
  if (state === 'failed') return '×';
  if (state === 'running') return '◌';
  return '○';
}

function checkStateLabel(check, t) {
  if (check.state === 'passed') {
    return check.verifiedBy === 'user' ? t('check.state.confirmed') : t('check.state.passed');
  }
  if (check.state === 'failed') return t('check.state.failed');
  if (check.state === 'running') return t('check.state.running');
  return t('check.state.todo');
}

function formatLatestEvidence(evidence, t) {
  if (evidence === SLATE_I18N.zh['latest.userConfirmedFallback']) {
    return t('latest.userConfirmedFallback');
  }
  if (evidence === SLATE_I18N.zh['latest.evidenceFallback']) {
    return t('latest.evidenceFallback');
  }
  return evidence || t('latest.evidenceFallback');
}

/**
 * Reusable on-demand full command output viewer for VerificationChecks (`checkId`)
 * and ObservedExecutions (`observedId`).
 *
 * @param {{
 *   targetKey: string,
 *   outputRef: string,
 *   onLoadOutput: () => Promise<{ content: string, bytes: number, truncated: boolean, fileName?: string }>,
 *   t: (key: string, vars?: Record<string, unknown>) => string,
 *   cache?: Map<string, { content: string, bytes: number, truncated: boolean, fileName?: string }>,
 *   triggerLabel?: string,
 * }} props
 */
function OutputViewer(props) {
  const { targetKey, outputRef, onLoadOutput, t, cache, triggerLabel } = props;
  const fallbackCacheRef = useRef(new Map());
  const cacheMap = cache || fallbackCacheRef.current;
  const cacheKey = `${targetKey}::${outputRef}`;

  const [viewState, setViewState] = useState(() => ({
    key: cacheKey,
    open: false,
    loading: false,
    artifact: cacheMap.get(cacheKey) || null,
    loadError: null,
    copyStatus: '',
  }));

  const isCurrentKey = viewState.key === cacheKey;
  const open = isCurrentKey ? viewState.open : false;
  const loading = isCurrentKey ? viewState.loading : false;
  const artifact = isCurrentKey ? viewState.artifact : (cacheMap.get(cacheKey) || null);
  const loadError = isCurrentKey ? viewState.loadError : null;
  const copyStatus = isCurrentKey ? viewState.copyStatus : '';

  const reqSeqRef = useRef(0);
  const copyTimerRef = useRef(null);

  useEffect(() => {
    reqSeqRef.current += 1;
    if (copyTimerRef.current !== null) {
      clearTimeout(copyTimerRef.current);
      copyTimerRef.current = null;
    }
    setViewState((prev) =>
      prev.key === cacheKey
        ? prev
        : {
            key: cacheKey,
            open: false,
            loading: false,
            artifact: cacheMap.get(cacheKey) || null,
            loadError: null,
            copyStatus: '',
          }
    );
  }, [cacheKey, cacheMap]);

  useEffect(() => {
    return () => {
      reqSeqRef.current += 1;
      if (copyTimerRef.current !== null) {
        clearTimeout(copyTimerRef.current);
        copyTimerRef.current = null;
      }
    };
  }, []);

  const handleToggle = async () => {
    if (open) {
      setViewState((prev) => ({ ...prev, key: cacheKey, open: false }));
      return;
    }

    const cached = cacheMap.get(cacheKey);
    if (cached) {
      setViewState({
        key: cacheKey,
        open: true,
        loading: false,
        artifact: cached,
        loadError: null,
        copyStatus: '',
      });
      return;
    }

    const seq = ++reqSeqRef.current;
    setViewState({
      key: cacheKey,
      open: true,
      loading: true,
      artifact: null,
      loadError: null,
      copyStatus: '',
    });
    try {
      const res = await onLoadOutput();
      if (seq !== reqSeqRef.current) return;
      const normalized = {
        content: typeof res?.content === 'string' ? res.content : '',
        bytes: typeof res?.bytes === 'number' ? res.bytes : 0,
        truncated: Boolean(res?.truncated),
        fileName: typeof res?.fileName === 'string' ? res.fileName : '',
      };
      cacheMap.set(cacheKey, normalized);
      setViewState({
        key: cacheKey,
        open: true,
        loading: false,
        artifact: normalized,
        loadError: null,
        copyStatus: '',
      });
    } catch (cause) {
      if (seq !== reqSeqRef.current) return;
      const code = cause && typeof cause === 'object' ? cause.code : '';
      const message = cause instanceof Error ? cause.message : String(cause);
      const nextErr =
        code === 'slate/output-not-found' ||
        code === 'slate/invalid-output-ref' ||
        /output artifact not found/i.test(message)
          ? { kind: 'missing', message: '' }
          : { kind: 'error', message };
      setViewState({
        key: cacheKey,
        open: true,
        loading: false,
        artifact: null,
        loadError: nextErr,
        copyStatus: '',
      });
    }
  };

  const handleCopy = async () => {
    if (!artifact) return;
    if (copyTimerRef.current !== null) {
      clearTimeout(copyTimerRef.current);
      copyTimerRef.current = null;
    }
    const ok = await copyTextToClipboard(artifact.content || '');
    if (ok) {
      setViewState((prev) => (prev.key === cacheKey ? { ...prev, copyStatus: 'copied' } : prev));
      copyTimerRef.current = setTimeout(() => {
        copyTimerRef.current = null;
        setViewState((prev) => (prev.key === cacheKey ? { ...prev, copyStatus: '' } : prev));
      }, COPY_FEEDBACK_MS);
    } else {
      setViewState((prev) => (prev.key === cacheKey ? { ...prev, copyStatus: 'failed' } : prev));
    }
  };

  return h('div', { className: 'sl-output-wrap' },
    h('button', {
      type: 'button',
      className: 'sl-text-btn',
      'aria-expanded': open,
      onClick: handleToggle,
    }, open ? t('output.hide') : (triggerLabel || t('output.viewFull'))),
    open
      ? h('div', { className: 'sl-output-panel' },
          h('div', { className: 'sl-output-toolbar' },
            artifact
              ? h('button', {
                  type: 'button',
                  className: 'sl-text-btn',
                  onClick: handleCopy,
                }, copyStatus === 'copied' ? t('output.copied') : t('output.copy'))
              : null,
            h('button', {
              type: 'button',
              className: 'sl-text-btn',
              onClick: () => setViewState((prev) => ({ ...prev, key: cacheKey, open: false })),
            }, t('output.hide'))
          ),
          loading
            ? h('div', { className: 'sl-output-note', role: 'status' }, t('output.loading'))
            : loadError
              ? h(
                  'div',
                  {
                    className: `sl-output-note ${loadError.kind === 'missing' ? 'is-warn' : 'is-error'}`,
                    role: loadError.kind === 'missing' ? 'status' : 'alert',
                  },
                  loadError.kind === 'missing'
                    ? t('output.missing')
                    : t('output.loadFailed', { message: loadError.message })
                )
              : artifact
                ? [
                    artifact.truncated
                      ? h('div', { key: 'trunc', className: 'sl-output-note is-warn', role: 'status' },
                          t('output.truncated', { bytes: artifact.bytes })
                        )
                      : null,
                    copyStatus === 'failed'
                      ? h('div', { key: 'copy-err', className: 'sl-output-note is-warn', role: 'status' },
                          t('output.copyFailed')
                        )
                      : null,
                    h(
                      'pre',
                      {
                        key: 'viewer',
                        className: 'sl-output-viewer',
                        tabIndex: 0,
                        role: 'region',
                        'aria-label': t('output.viewerAriaLabel'),
                      },
                      artifact.content.length > 0 ? artifact.content : t('output.empty')
                    ),
                  ]
                : null
        )
      : null
  );
}

function App(props) {
  const {
    sessionId,
    useTabInfo,
    useSessions,
    useSessionStatus,
    useWorkspaces,
    callRpc,
    requestWidth,
    openSession,
    isLiveHttp,
    getLocale,
    subscribeLocale,
    toggleLocale,
  } = props;

  const { sidebar, panel, tab } = useTabInfo();
  const [locale, setLocaleState] = useState(() => (getLocale ? getLocale() : 'zh'));

  useEffect(() => {
    if (!subscribeLocale || !getLocale) return undefined;
    setLocaleState(getLocale());
    return subscribeLocale((next) => setLocaleState(next));
  }, [getLocale, subscribeLocale]);

  const t = useMemo(() => SLATE_I18N.createTranslator(locale), [locale]);

  const sessionCwd = useSessions ? useSessions((s) => s?.byId?.[sessionId]?.cwd) : '';
  const boundWorkspacePath = useWorkspaces
    ? useWorkspaces((w) => w?.items?.find((item) => item.sessionIds?.includes(sessionId))?.path)
    : '';
  const workspacePath = boundWorkspacePath || sessionCwd || '';

  const sessionsById = useSessions ? useSessions((s) => s?.byId) : null;
  const sessionStatuses = useSessionStatus ? useSessionStatus((s) => s) : null;
  const workspaceItems = useWorkspaces ? useWorkspaces((w) => w?.items) : null;
  const archivedSessionIds = useWorkspaces ? useWorkspaces((w) => w?.archivedSessionIds) : null;

  const archivedSessionSet = useMemo(
    () =>
      new Set(
        archivedSessionIds && typeof archivedSessionIds[Symbol.iterator] === 'function'
          ? [...archivedSessionIds]
          : []
      ),
    [archivedSessionIds]
  );

  const isSessionRunning = useCallback(
    (id) => {
      if (!id || archivedSessionSet.has(id)) return false;
      const fromStatus =
        typeof sessionStatuses?.get === 'function'
          ? sessionStatuses.get(id)?.running
          : sessionStatuses?.[id]?.running;
      if (typeof fromStatus === 'boolean') return fromStatus;
      return sessionsById?.[id]?.running === true;
    },
    [archivedSessionSet, sessionStatuses, sessionsById]
  );

  const isTaskRunning = useCallback(
    (task) => {
      if (!task || task.archived) return false;
      const ids = Array.isArray(task.sessionIds) ? task.sessionIds : [];
      for (const id of ids) {
        if (isSessionRunning(id)) return true;
      }
      if (task.primarySessionId && !ids.includes(task.primarySessionId)) {
        return isSessionRunning(task.primarySessionId);
      }
      return false;
    },
    [isSessionRunning]
  );

  const hasLiveSessions = Boolean(
    sessionsById &&
      typeof sessionsById === 'object' &&
      Object.keys(sessionsById).length > 0
  );

  const liveSessionSnapshot = useMemo(() => {
    if (!hasLiveSessions || !Array.isArray(workspaceItems)) {
      return null;
    }

    const normalizePath = (p) => {
      if (typeof p !== 'string') return '';
      const trimmed = p.replace(/\\/g, '/').replace(/\/+$/, '');
      const normalizedDrive = trimmed.replace(/^([A-Z]):(?=\/|$)/, (_, d) => `${d.toLowerCase()}:`);
      return normalizedDrive || (p ? '/' : '');
    };
    const targetPath = normalizePath(workspacePath);
    const matched =
      workspaceItems.find((item) => Array.isArray(item?.sessionIds) && item.sessionIds.includes(sessionId)) ||
      (targetPath ? workspaceItems.find((item) => normalizePath(item?.path) === targetPath) : null);

    if (!matched || !Array.isArray(matched.sessionIds)) {
      return null;
    }

    const seen = new Set();
    const items = [];

    for (const id of matched.sessionIds) {
      if (typeof id !== 'string' || !id || id === sessionId || seen.has(id)) continue;
      if (archivedSessionSet.has(id)) continue;
      const summary = sessionsById[id];
      if (!summary || summary.blank === true || summary.origin === 'subagent') continue;
      seen.add(id);
      const label = formatSessionLabel(id);
      const rawTitle = String(
        summary.displayTitle ||
          summary.projections?.values?.title ||
          summary.title ||
          ''
      ).trim();
      const rawTs = summary.updatedAt ?? summary.lastActiveAt ?? summary.createdAt;
      const ts =
        typeof rawTs === 'number' && Number.isFinite(rawTs)
          ? rawTs
          : (typeof rawTs === 'string' && rawTs ? Date.parse(rawTs) || 0 : 0);
      items.push({ id, label, title: rawTitle, ts });
    }

    items.sort((a, b) => b.ts - a.ts);
    return {
      totalSessions: items.length,
      recentSessions: items,
    };
  }, [hasLiveSessions, sessionsById, workspaceItems, archivedSessionSet, sessionId, workspacePath]);

  const [project, setProject] = useState(EMPTY_VIEW);
  const [workspaceContext, setWorkspaceContext] = useState(null);
  const [showAllSessions, setShowAllSessions] = useState(false);
  const [initStarted, setInitStarted] = useState(false);
  const [quickInitPending, setQuickInitPending] = useState(false);
  const [navNotice, setNavNotice] = useState(null);
  const [fixStartedNotice, setFixStartedNotice] = useState(false);
  const [dispatchingFixKey, setDispatchingFixKey] = useState('');
  const [taskDispatchNotice, setTaskDispatchNotice] = useState('');
  const [dispatchingTaskId, setDispatchingTaskId] = useState('');
  const [pickingDispatchTaskId, setPickingDispatchTaskId] = useState(null);
  const [dispatchTargetSessionId, setDispatchTargetSessionId] = useState('__new__');
  const [createDispatchPending, setCreateDispatchPending] = useState(false);
  const [sseDegraded, setSseDegraded] = useState(false);
  const [refreshStatus, setRefreshStatus] = useState('');
  const [refreshedTime, setRefreshedTime] = useState('');
  const [copySummaryStatus, setCopySummaryStatus] = useState('');
  const [exportFallbackText, setExportFallbackText] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  const [goalEditing, setGoalEditing] = useState(false);
  const [goalDraft, setGoalDraft] = useState('');
  const [criteriaDraft, setCriteriaDraft] = useState('');

  const [observedExpanded, setObservedExpanded] = useState(true);
  const [linkingObservedId, setLinkingObservedId] = useState(null);
  const [linkTaskId, setLinkTaskId] = useState('');

  const [creatingTask, setCreatingTask] = useState(false);
  const [newTaskDraft, setNewTaskDraft] = useState({ title: '', priority: 'P1', nextDeliverable: '' });
  const [createTaskError, setCreateTaskError] = useState('');

  const [editingTaskId, setEditingTaskId] = useState(null);
  const [confirmDeleteTaskId, setConfirmDeleteTaskId] = useState(null);
  const [taskDraft, setTaskDraft] = useState({ title: '', priority: 'P1', progressEstimate: 0, nextDeliverable: '' });
  const [taskEditError, setTaskEditError] = useState('');

  const [taskFilter, setTaskFilter] = useState('all');
  const [verifiedGroupExpanded, setVerifiedGroupExpanded] = useState(false);
  const [archivedGroupExpanded, setArchivedGroupExpanded] = useState(false);

  const [openCheckId, setOpenCheckId] = useState(null);
  const [confirmDeleteCheckId, setConfirmDeleteCheckId] = useState(null);
  const [openIssueId, setOpenIssueId] = useState(null);
  const [confirmDeleteIssueId, setConfirmDeleteIssueId] = useState(null);

  const rootRef = useRef(null);
  const exportTextareaRef = useRef(null);
  const outputCacheRef = useRef(new Map());
  const latestRevisionRef = useRef(-1);
  const latestWorkspaceRef = useRef('');
  const contextSeqRef = useRef(0);
  const copyResetTimerRef = useRef(null);
  const refreshResetTimerRef = useRef(null);

  const isSurfaceVisible = Boolean(tab?.visible && sidebar?.expanded);
  const surfaceVisibleRef = useRef(isSurfaceVisible);
  surfaceVisibleRef.current = isSurfaceVisible;

  const wasVisibleRef = useRef(
    Boolean(isSurfaceVisible && (typeof document === 'undefined' || !document.hidden))
  );
  const transportControlRef = useRef(null);

  const applyView = useCallback((view) => {
    if (!view) return;
    latestRevisionRef.current = view.revision ?? 0;
    latestWorkspaceRef.current = view.workspacePath || '';
    setProject(view);
    if (view.goal || (view.tasks && view.tasks.length > 0)) {
      setInitStarted(false);
    }
  }, []);

  const refresh = useCallback(async () => {
    try {
      const view = await callRpc('getState', { sessionId, workspacePath });
      if (view) applyView(view);
      setError('');
      return true;
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause));
      return false;
    }
  }, [callRpc, sessionId, workspacePath, applyView]);

  const loadWorkspaceContext = useCallback(async () => {
    const seq = ++contextSeqRef.current;
    if (!workspacePath && !sessionId) {
      setWorkspaceContext(null);
      return;
    }
    try {
      const ctxInfo = await callRpc('getWorkspaceContext', { sessionId, workspacePath });
      if (seq === contextSeqRef.current) {
        setWorkspaceContext(ctxInfo || null);
      }
    } catch {
      // Zero-token workspace context is advisory only; keep empty state interactive on failure.
    }
  }, [callRpc, sessionId, workspacePath]);

  useEffect(() => {
    outputCacheRef.current.clear();
    setShowAllSessions(false);
    setNavNotice(null);
    setFixStartedNotice(false);
    setDispatchingFixKey('');
    setTaskDispatchNotice('');
    setDispatchingTaskId('');
    setPickingDispatchTaskId(null);
    setDispatchTargetSessionId('__new__');
    setCreateDispatchPending(false);
    setConfirmDeleteTaskId(null);
    setEditingTaskId(null);
    setTaskEditError('');
    setCreatingTask(false);
    setCreateTaskError('');
    setNewTaskDraft({ title: '', priority: 'P1', nextDeliverable: '' });
    setObservedExpanded(true);
    setLinkingObservedId(null);
    setLinkTaskId('');
    setTaskFilter('all');
    setVerifiedGroupExpanded(false);
    setArchivedGroupExpanded(false);
    setOpenCheckId(null);
    setConfirmDeleteCheckId(null);
    setOpenIssueId(null);
    setConfirmDeleteIssueId(null);
    setQuickInitPending(false);
    setExportFallbackText('');
    setCopySummaryStatus('');
    setRefreshStatus('');
    setRefreshedTime('');
    if (refreshResetTimerRef.current !== null) {
      clearTimeout(refreshResetTimerRef.current);
      refreshResetTimerRef.current = null;
    }
  }, [sessionId, workspacePath]);

  useEffect(() => {
    return () => {
      if (copyResetTimerRef.current !== null) {
        clearTimeout(copyResetTimerRef.current);
        copyResetTimerRef.current = null;
      }
      if (refreshResetTimerRef.current !== null) {
        clearTimeout(refreshResetTimerRef.current);
        refreshResetTimerRef.current = null;
      }
    };
  }, []);

  useEffect(() => {
    if (!exportFallbackText) return;
    const el = exportTextareaRef.current;
    if (el && typeof el.focus === 'function') {
      el.focus();
      if (typeof el.select === 'function') el.select();
    }
  }, [exportFallbackText]);

  useEffect(() => {
    latestRevisionRef.current = -1;
    setError('');
    setInitStarted(false);
    setWorkspaceContext(null);
    refresh();
    loadWorkspaceContext();
  }, [refresh, loadWorkspaceContext]);

  // SSE-first live sync with exponential backoff fallback (3s -> 6s -> 12s) and visibility pause (FR-12).
  useEffect(() => {
    let disposed = false;
    let source = null;
    let sseHealthy = false;
    let degraded = false;
    let backoffIndex = 0;
    let pollTimer = null;
    let inFlightPoll = false;

    const canUseSse = Boolean(
      isLiveHttp && (workspacePath || sessionId) && typeof EventSource !== 'undefined'
    );

    const clearPollTimer = () => {
      if (pollTimer !== null) {
        clearTimeout(pollTimer);
        pollTimer = null;
      }
    };

    const isCurrentlyVisible = () =>
      Boolean(surfaceVisibleRef.current && (typeof document === 'undefined' || !document.hidden));

    const openStateCode = () =>
      typeof EventSource !== 'undefined' && typeof EventSource.OPEN === 'number'
        ? EventSource.OPEN
        : 1;

    const closedStateCode = () =>
      typeof EventSource !== 'undefined' && typeof EventSource.CLOSED === 'number'
        ? EventSource.CLOSED
        : 2;

    const markSseHealthy = () => {
      if (disposed) return;
      sseHealthy = true;
      degraded = false;
      backoffIndex = 0;
      clearPollTimer();
      setSseDegraded(false);
      setError((prev) => (prev ? '' : prev));
    };

    const runSinglePoll = async () => {
      if (disposed || inFlightPoll) return false;
      inFlightPoll = true;
      try {
        const next = await callRpc('getState', { sessionId, workspacePath });
        if (disposed) return false;
        setError((prev) => (prev ? '' : prev));
        if (
          next &&
          (next.revision !== latestRevisionRef.current ||
            next.workspacePath !== latestWorkspaceRef.current)
        ) {
          applyView(next);
        }
        return true;
      } catch (cause) {
        if (!disposed) {
          setError(cause instanceof Error ? cause.message : String(cause));
        }
        return false;
      } finally {
        inFlightPoll = false;
      }
    };

    const openEventSource = () => {
      if (disposed || !canUseSse) return;
      if (source) {
        try {
          source.close();
        } catch {
          // Ignore close errors.
        }
        source = null;
      }

      const qs = new URLSearchParams({
        sessionId: sessionId || '',
        workspacePath: workspacePath || '',
      });
      const sseUrl = `${resolveApiUrl(SSE_RELATIVE_PATH)}?${qs.toString()}`;
      const es = new EventSource(sseUrl);
      source = es;

      es.addEventListener('open', () => {
        if (disposed || source !== es) return;
        markSseHealthy();
      });

      es.addEventListener('state', (event) => {
        if (disposed || source !== es) return;
        markSseHealthy();
        try {
          const next = JSON.parse(event.data);
          applyView(next);
          setError('');
        } catch {
          // Ignore malformed SSE payload.
        }
      });

      es.addEventListener('error', () => {
        if (disposed || source !== es) return;
        if (es.readyState === openStateCode()) {
          // Server-emitted error event on an otherwise open SSE connection; keep stream healthy.
          return;
        }
        enterDegradedMode();
      });
    };

    const scheduleFallbackPoll = () => {
      clearPollTimer();
      if (disposed || sseHealthy || !degraded || !isCurrentlyVisible()) return;
      const delay = POLL_BACKOFF_STEPS[Math.min(backoffIndex, POLL_BACKOFF_STEPS.length - 1)];
      pollTimer = setTimeout(async () => {
        pollTimer = null;
        if (disposed || sseHealthy || !degraded || !isCurrentlyVisible()) return;
        const ok = await runSinglePoll();
        if (disposed || sseHealthy || !degraded) return;
        if (ok && canUseSse && (!source || source.readyState === closedStateCode())) {
          // Server responded over RPC while EventSource was permanently CLOSED; re-establish SSE.
          openEventSource();
        }
        if (disposed || sseHealthy || !degraded || !isCurrentlyVisible()) return;
        backoffIndex = Math.min(backoffIndex + 1, POLL_BACKOFF_STEPS.length - 1);
        scheduleFallbackPoll();
      }, delay);
    };

    const enterDegradedMode = () => {
      if (disposed) return;
      sseHealthy = false;
      if (!degraded) {
        degraded = true;
        backoffIndex = 0;
      }
      setSseDegraded(canUseSse);
      if (isCurrentlyVisible() && pollTimer === null) {
        scheduleFallbackPoll();
      }
    };

    const pausePolling = () => {
      clearPollTimer();
    };

    const resumeAfterVisible = async () => {
      if (disposed || !isCurrentlyVisible()) return;
      clearPollTimer();
      const ok = await runSinglePoll();
      if (disposed || !isCurrentlyVisible()) return;
      if (!sseHealthy && degraded) {
        if (ok && canUseSse && (!source || source.readyState === closedStateCode())) {
          openEventSource();
        }
        if (!sseHealthy && degraded && isCurrentlyVisible()) {
          scheduleFallbackPoll();
        }
      }
    };

    const reconnectIfDegraded = () => {
      if (disposed || !canUseSse) return;
      if (!sseHealthy || !source || source.readyState !== openStateCode()) {
        openEventSource();
      }
    };

    transportControlRef.current = { pausePolling, resumeAfterVisible, reconnectIfDegraded };
    setSseDegraded(false);

    if (canUseSse) {
      openEventSource();
    } else if (workspacePath || sessionId) {
      enterDegradedMode();
    }

    return () => {
      disposed = true;
      clearPollTimer();
      if (transportControlRef.current?.pausePolling === pausePolling) {
        transportControlRef.current = null;
      }
      if (source) {
        try {
          source.close();
        } catch {
          // Ignore close errors.
        }
        source = null;
      }
    };
  }, [isLiveHttp, sessionId, workspacePath, callRpc, applyView]);

  // Coordinate document.visibilitychange + sidebar/tab visibility transitions (FR-12).
  useEffect(() => {
    const syncVisibility = () => {
      const nowVisible = Boolean(
        surfaceVisibleRef.current && (typeof document === 'undefined' || !document.hidden)
      );
      if (nowVisible === wasVisibleRef.current) return;
      wasVisibleRef.current = nowVisible;
      const controller = transportControlRef.current;
      if (!controller) return;
      if (!nowVisible) {
        controller.pausePolling();
      } else {
        void controller.resumeAfterVisible();
      }
    };

    syncVisibility();

    if (typeof document !== 'undefined' && typeof document.addEventListener === 'function') {
      document.addEventListener('visibilitychange', syncVisibility);
      return () => document.removeEventListener('visibilitychange', syncVisibility);
    }
    return undefined;
  }, [isSurfaceVisible]);

  useEffect(() => {
    if (
      !tab.visible ||
      !sidebar.expanded ||
      sidebar.fullscreen ||
      panel.isFloating ||
      panel.isSoleDockedPane === false
    ) {
      return;
    }
    return requestWidth(420);
  }, [
    tab.visible,
    sidebar.expanded,
    sidebar.fullscreen,
    panel.isFloating,
    panel.isSoleDockedPane,
    requestWidth,
  ]);

  const runMutation = useCallback(async (endpoint, payload, onSuccess) => {
    setBusy(true);
    try {
      const next = await callRpc(endpoint, { sessionId, workspacePath, ...payload });
      if (next) applyView(next);
      setError('');
      onSuccess?.();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause));
    } finally {
      setBusy(false);
    }
  }, [callRpc, sessionId, workspacePath, applyView]);

  const openGoalEditor = () => {
    setGoalDraft(project.goal || '');
    setCriteriaDraft((project.acceptanceCriteria || []).join('\n'));
    setGoalEditing(true);
  };

  const saveGoal = () =>
    runMutation(
      'updateGoal',
      { goal: goalDraft, acceptanceCriteria: criteriaDraft },
      () => setGoalEditing(false)
    );

  const restoreGoal = () => runMutation('restoreGoal', {});

  const runQuickInit = useCallback(async () => {
    setBusy(true);
    setQuickInitPending(true);
    try {
      const res = await callRpc('quickInit', { sessionId, workspacePath });
      setError('');
      setInitStarted(true);
      if (res?.sessionId) {
        openSession(res.sessionId);
      }
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause));
    } finally {
      setQuickInitPending(false);
      setBusy(false);
    }
  }, [callRpc, sessionId, workspacePath, openSession]);

  const runFixSession = useCallback(
    async ({ checkId = '', issueId = '' }) => {
      const targetKey = issueId ? `issue:${issueId}` : (checkId ? `check:${checkId}` : '');
      if (!targetKey || busy) return;
      setBusy(true);
      setDispatchingFixKey(targetKey);
      setFixStartedNotice(false);
      try {
        const res = await callRpc('dispatchFixSession', {
          sessionId,
          workspacePath,
          ...(checkId ? { checkId } : {}),
          ...(issueId ? { issueId } : {}),
        });
        setError('');
        setNavNotice(null);
        setFixStartedNotice(true);
        if (res?.sessionId) {
          openSession(res.sessionId);
        }
      } catch (cause) {
        setFixStartedNotice(false);
        setError(cause instanceof Error ? cause.message : String(cause));
      } finally {
        setDispatchingFixKey('');
        setBusy(false);
      }
    },
    [busy, callRpc, sessionId, workspacePath, openSession]
  );

  const runTaskSession = useCallback(
    async (taskId, targetSessionId = '__new__') => {
      if (!taskId || busy) return;
      const cleanTarget = typeof targetSessionId === 'string' && targetSessionId.trim()
        ? targetSessionId.trim()
        : '__new__';
      setBusy(true);
      setDispatchingTaskId(taskId);
      setTaskDispatchNotice('');
      setFixStartedNotice(false);
      try {
        const res = await callRpc('dispatchTaskSession', {
          sessionId,
          workspacePath,
          taskId,
          ...(cleanTarget !== '__new__' ? { targetSessionId: cleanTarget } : {}),
        });
        if (res?.view) applyView(res.view);
        setError('');
        setNavNotice(null);
        setPickingDispatchTaskId(null);
        setDispatchTargetSessionId('__new__');
        if (res?.reused && res?.sessionId === sessionId) {
          setTaskDispatchNotice('current');
        } else if (res?.reused) {
          setTaskDispatchNotice('existing');
          if (res?.sessionId) openSession(res.sessionId);
        } else {
          setTaskDispatchNotice('new');
          if (res?.sessionId) openSession(res.sessionId);
        }
      } catch (cause) {
        setTaskDispatchNotice('');
        setError(cause instanceof Error ? cause.message : String(cause));
      } finally {
        setDispatchingTaskId('');
        setBusy(false);
      }
    },
    [busy, callRpc, sessionId, workspacePath, applyView, openSession]
  );

  const handleManualRefresh = useCallback(async () => {
    if (busy || refreshStatus === 'loading') return;
    if (refreshResetTimerRef.current !== null) {
      clearTimeout(refreshResetTimerRef.current);
      refreshResetTimerRef.current = null;
    }
    setNavNotice(null);
    setFixStartedNotice(false);
    setTaskDispatchNotice('');
    setCopySummaryStatus('');
    outputCacheRef.current.clear();
    setRefreshStatus('loading');
    const [ok] = await Promise.all([refresh(), loadWorkspaceContext()]);
    transportControlRef.current?.reconnectIfDegraded?.();
    if (ok) {
      const nowTime = new Date().toLocaleTimeString(locale === 'en' ? 'en-US' : 'zh-CN', {
        hour: '2-digit',
        minute: '2-digit',
        second: '2-digit',
        hour12: false,
      });
      setRefreshedTime(nowTime);
      setRefreshStatus('done');
      refreshResetTimerRef.current = setTimeout(() => {
        setRefreshStatus('');
        refreshResetTimerRef.current = null;
      }, COPY_FEEDBACK_MS);
    } else {
      setRefreshStatus('');
    }
  }, [busy, refreshStatus, refresh, loadWorkspaceContext, locale]);

  const handleCopySummary = useCallback(async () => {
    const markdown = SLATE_EXPORT.formatDeliveryMarkdown(project, locale);
    if (copyResetTimerRef.current !== null) {
      clearTimeout(copyResetTimerRef.current);
      copyResetTimerRef.current = null;
    }
    try {
      if (
        typeof navigator !== 'undefined' &&
        navigator.clipboard &&
        typeof navigator.clipboard.writeText === 'function'
      ) {
        await navigator.clipboard.writeText(markdown);
        setExportFallbackText('');
        setCopySummaryStatus('copied');
        copyResetTimerRef.current = setTimeout(() => {
          copyResetTimerRef.current = null;
          setCopySummaryStatus('');
        }, COPY_FEEDBACK_MS);
        return;
      }
    } catch {
      // Fall through to controlled read-only textarea fallback.
    }
    setCopySummaryStatus('');
    setExportFallbackText(markdown);
  }, [project, locale]);

  const resolveSessionTarget = useCallback(
    (preferredId, fallbackIds = []) => {
      const seen = new Set();
      const candidates = [];
      for (const raw of [preferredId, ...(Array.isArray(fallbackIds) ? fallbackIds : [])]) {
        const id = typeof raw === 'string' ? raw.trim() : '';
        if (!id || seen.has(id)) continue;
        seen.add(id);
        candidates.push(id);
      }
      if (candidates.length === 0) {
        return { status: 'unlinked', sessionId: '', label: '' };
      }
      if (!hasLiveSessions) {
        return {
          status: 'unknown',
          sessionId: candidates[0],
          label: formatSessionLabel(candidates[0]),
        };
      }
      for (const id of candidates) {
        if (sessionsById[id] && !archivedSessionSet.has(id)) {
          return {
            status: 'openable',
            sessionId: id,
            label: formatSessionLabel(id),
          };
        }
      }
      const primary = candidates[0];
      return {
        status: archivedSessionSet.has(primary) ? 'archived' : 'missing',
        sessionId: primary,
        label: formatSessionLabel(primary),
      };
    },
    [hasLiveSessions, sessionsById, archivedSessionSet]
  );

  const safeOpenSession = useCallback(
    (preferredId, { fallbackIds = [], label = '', allowDeleteHint = false } = {}) => {
      const target = resolveSessionTarget(preferredId, fallbackIds);
      if (target.status === 'openable' || target.status === 'unknown') {
        setNavNotice(null);
        if (!target.sessionId || target.sessionId === sessionId) {
          return;
        }
        openSession(target.sessionId);
        return;
      }
      if (target.status === 'unlinked') {
        setNavNotice({ kind: 'unlinked' });
        return;
      }
      setNavNotice({
        kind: 'unavailable',
        label: label || target.label || '',
        status: target.status,
        allowDeleteHint,
      });
    },
    [resolveSessionTarget, sessionId, openSession]
  );

  const navNoticeText = useMemo(() => {
    if (!navNotice) return '';
    if (navNotice.kind === 'unlinked') {
      return t('task.noSessionNotice');
    }
    const reason =
      navNotice.status === 'archived'
        ? t('session.reasonArchived')
        : t('session.reasonMissing');
    const displayLabel = navNotice.label || t('session.fallbackLabel');
    return navNotice.allowDeleteHint
      ? t('nav.sessionUnavailableWithDelete', { label: displayLabel, reason })
      : t('nav.sessionUnavailable', { label: displayLabel, reason });
  }, [navNotice, t]);

  const startTaskEdit = (task) => {
    setConfirmDeleteTaskId(null);
    setPickingDispatchTaskId(null);
    setCreatingTask(false);
    setTaskEditError('');
    setEditingTaskId(task.id);
    setTaskDraft({
      title: task.title || '',
      priority: task.priority,
      progressEstimate: task.progressEstimate,
      nextDeliverable: task.nextDeliverable || '',
    });
  };

  const saveTask = () => {
    const cleanTitle = String(taskDraft.title || '').trim();
    if (!cleanTitle) {
      setTaskEditError(t('tasks.titleRequired'));
      return;
    }
    setTaskEditError('');
    return runMutation(
      'updateTask',
      {
        taskId: editingTaskId,
        title: cleanTitle,
        priority: taskDraft.priority,
        progressEstimate: taskDraft.progressEstimate,
        nextDeliverable: taskDraft.nextDeliverable,
      },
      () => {
        setEditingTaskId(null);
        setTaskEditError('');
      }
    );
  };

  const submitCreateTask = async ({ dispatchAfter = false } = {}) => {
    const cleanTitle = String(newTaskDraft.title || '').trim();
    if (!cleanTitle) {
      setCreateTaskError(t('tasks.titleRequired'));
      return;
    }
    setCreateTaskError('');
    if (!dispatchAfter) {
      return runMutation(
        'createTask',
        {
          title: cleanTitle,
          priority: newTaskDraft.priority,
          nextDeliverable: newTaskDraft.nextDeliverable,
        },
        () => {
          setCreatingTask(false);
          setCreateTaskError('');
          setNewTaskDraft({ title: '', priority: 'P1', nextDeliverable: '' });
        }
      );
    }

    const prevIds = new Set((project.tasks || []).map((tk) => tk.id));
    setBusy(true);
    setCreateDispatchPending(true);
    setTaskDispatchNotice('');
    setFixStartedNotice(false);
    try {
      const createdView = await callRpc('createTask', {
        sessionId,
        workspacePath,
        title: cleanTitle,
        priority: newTaskDraft.priority,
        nextDeliverable: newTaskDraft.nextDeliverable,
      });
      if (createdView) applyView(createdView);
      setCreatingTask(false);
      setCreateTaskError('');
      setNewTaskDraft({ title: '', priority: 'P1', nextDeliverable: '' });

      const newTask = (createdView?.tasks || []).find((tk) => !prevIds.has(tk.id));
      if (newTask?.id) {
        const res = await callRpc('dispatchTaskSession', {
          sessionId,
          workspacePath,
          taskId: newTask.id,
        });
        if (res?.view) applyView(res.view);
        setError('');
        setNavNotice(null);
        setTaskDispatchNotice('new');
        if (res?.sessionId) {
          openSession(res.sessionId);
        }
      }
    } catch (cause) {
      setTaskDispatchNotice('');
      setError(cause instanceof Error ? cause.message : String(cause));
    } finally {
      setCreateDispatchPending(false);
      setBusy(false);
    }
  };

  const focusPriorityTarget = (item) => {
    if (!item) return;
    if (item.kind === 'issue') {
      setOpenIssueId(item.id);
      setTimeout(() => {
        rootRef.current?.querySelector(`[data-issue-id="${escapeSelectorValue(item.id)}"]`)?.scrollIntoView({ block: 'center' });
      }, 0);
      return;
    }
    if (item.kind === 'check') {
      setOpenCheckId(item.id);
      setTimeout(() => {
        rootRef.current?.querySelector(`[data-check-id="${escapeSelectorValue(item.id)}"]`)?.scrollIntoView({ block: 'center' });
      }, 0);
    }
  };

  const tasks = project.tasks || [];
  const activeTasks = useMemo(() => {
    if (Array.isArray(project.activeTasks)) return project.activeTasks;
    return tasks.filter((tk) => !tk.archived);
  }, [project.activeTasks, tasks]);
  const archivedTasks = useMemo(() => {
    if (Array.isArray(project.archivedTasks)) return project.archivedTasks;
    return tasks.filter((tk) => Boolean(tk.archived));
  }, [project.archivedTasks, tasks]);
  const unverifiedActiveTasks = useMemo(
    () => activeTasks.filter((tk) => !tk.verified),
    [activeTasks]
  );
  const verifiedActiveTasks = useMemo(
    () => activeTasks.filter((tk) => Boolean(tk.verified)),
    [activeTasks]
  );
  const orderedActiveTasks = useMemo(
    () => [...unverifiedActiveTasks, ...verifiedActiveTasks],
    [unverifiedActiveTasks, verifiedActiveTasks]
  );
  const observedExecutions = useMemo(
    () => (project.observedExecutions || []).filter((obs) => obs && !obs.dismissed),
    [project.observedExecutions]
  );
  const checks = project.checks || [];
  const issues = project.issues || [];
  const summary = project.summary || EMPTY_VIEW.summary;

  const canDispatchFix = Boolean(isLiveHttp && workspaceContext?.canQuickInit !== false);
  const dispatchableSessions = useMemo(() => {
    const normalizePath = (p) => {
      if (typeof p !== 'string') return '';
      const trimmed = p.replace(/\\/g, '/').replace(/\/+$/, '');
      const normalizedDrive = trimmed.replace(/^([A-Z]):(?=\/|$)/, (_, d) => `${d.toLowerCase()}:`);
      return normalizedDrive || (p ? '/' : '');
    };
    const parseTs = (raw) => {
      if (typeof raw === 'number' && Number.isFinite(raw)) return raw;
      if (typeof raw === 'string' && raw) return Date.parse(raw) || 0;
      return 0;
    };

    const result = [];
    const seen = new Set();
    if (sessionId && !archivedSessionSet.has(sessionId)) {
      const curSummary = sessionsById?.[sessionId];
      const curLabel = formatSessionLabel(sessionId);
      const curTitle = String(
        curSummary?.displayTitle ||
          curSummary?.projections?.values?.title ||
          curSummary?.title ||
          ''
      ).trim();
      seen.add(sessionId);
      result.push({
        id: sessionId,
        label: curLabel,
        title: curTitle || curLabel,
        isCurrent: true,
        ts: Number.MAX_SAFE_INTEGER,
      });
    }

    const others = [];
    const addCandidate = (id, title, label, ts) => {
      if (typeof id !== 'string' || !id || seen.has(id) || archivedSessionSet.has(id)) return;
      const liveSummary = sessionsById?.[id];
      if (liveSummary && (liveSummary.blank === true || liveSummary.origin === 'subagent')) return;
      seen.add(id);
      const resolvedLabel = label || formatSessionLabel(id);
      const liveTitle = String(
        liveSummary?.displayTitle ||
          liveSummary?.projections?.values?.title ||
          liveSummary?.title ||
          ''
      ).trim();
      others.push({
        id,
        label: resolvedLabel,
        title: liveTitle || String(title || '').trim() || resolvedLabel,
        isCurrent: false,
        ts: ts || parseTs(liveSummary?.updatedAt ?? liveSummary?.lastActiveAt ?? liveSummary?.createdAt),
      });
    };

    // 1. Live workspace sessions (matched via workspaceItems)
    for (const item of liveSessionSnapshot?.recentSessions || []) {
      addCandidate(item?.id, item?.title, item?.label, item?.ts);
    }

    // 2. Direct sessionsById scan matching normalized workspacePath (catches sessions not yet in workspaceItems)
    const targetPath = normalizePath(workspacePath);
    if (targetPath && sessionsById && typeof sessionsById === 'object') {
      for (const [id, summary] of Object.entries(sessionsById)) {
        if (!summary || summary.blank === true || summary.origin === 'subagent') continue;
        if (normalizePath(summary.cwd) !== targetPath) continue;
        addCandidate(
          id,
          summary.displayTitle || summary.projections?.values?.title || summary.title || '',
          formatSessionLabel(id),
          parseTs(summary.updatedAt ?? summary.lastActiveAt ?? summary.createdAt)
        );
      }
    }

    // 3. Host workspaceContext fallback (workspaceRegistry + session/list)
    for (const item of workspaceContext?.recentSessions || []) {
      addCandidate(item?.id, item?.title, item?.label, parseTs(item?.updatedAt));
    }

    others.sort((a, b) => b.ts - a.ts);
    return [...result, ...others];
  }, [sessionId, workspacePath, archivedSessionSet, sessionsById, liveSessionSnapshot, workspaceContext]);
  const showTaskFilter = activeTasks.length > 5;
  const effectiveTaskFilter = showTaskFilter ? taskFilter : 'all';
  const shouldCollapseVerified = effectiveTaskFilter === 'all' && verifiedActiveTasks.length >= 3;

  const hasProjectContent = Boolean(
    (typeof project.goal === 'string' && project.goal.trim()) ||
    (project.acceptanceCriteria && project.acceptanceCriteria.length > 0) ||
    tasks.length > 0 ||
    checks.length > 0 ||
    issues.length > 0
  );

  const updatedText = useMemo(() => {
    if (!project.updatedAt) return t('header.waitingForReport');
    const time = new Date(project.updatedAt).toLocaleTimeString(
      locale === 'en' ? 'en-US' : 'zh-CN',
      {
        hour: '2-digit',
        minute: '2-digit',
      }
    );
    return t('header.updatedAt', { time });
  }, [project.updatedAt, locale, t]);

  const goalEditor = h('div', {
    className: 'sl-editor sl-goal-editor',
    onKeyDown: (e) => {
      if (e.key === 'Escape') setGoalEditing(false);
    },
  },
    h('div', { className: 'sl-editor-head' }, h('span', null, t('goal.editorTitle'))),
    h('label', { className: 'sl-field' },
      t('goal.label'),
      h('textarea', {
        rows: 3,
        value: goalDraft,
        placeholder: t('goal.placeholder'),
        onChange: (e) => setGoalDraft(e.target.value),
      })
    ),
    h('label', { className: 'sl-field' },
      t('goal.criteriaLabel'),
      h('textarea', {
        rows: 3,
        value: criteriaDraft,
        placeholder: t('goal.criteriaPlaceholder'),
        onChange: (e) => setCriteriaDraft(e.target.value),
      })
    ),
    h('div', { className: 'sl-editor-note' }, t('goal.editorNote')),
    h('div', { className: 'sl-editor-actions' },
      h('button', { type: 'button', className: 'sl-btn', disabled: busy, onClick: () => setGoalEditing(false) }, t('common.cancel')),
      h('button', { type: 'button', className: 'sl-btn-primary', disabled: busy, onClick: saveGoal }, t('goal.save'))
    )
  );

  const renderTask = (task) => {
    const isArchived = Boolean(task.archived);
    const isEditing = !isArchived && editingTaskId === task.id;
    const isConfirmingDelete = confirmDeleteTaskId === task.id;
    const isPickingDispatch = !isArchived && !task.verified && pickingDispatchTaskId === task.id;
    const effectiveDispatchTarget =
      dispatchTargetSessionId === '__new__' ||
      dispatchableSessions.some((s) => s.id === dispatchTargetSessionId)
        ? dispatchTargetSessionId
        : '__new__';
    const taskRunning = isTaskRunning(task);
    const fallbackSessionIds = [...(task.sessionIds || [])].reverse();
    const taskNav = resolveSessionTarget(task.primarySessionId, fallbackSessionIds);
    const isSessionUnlinked = taskNav.status === 'unlinked';
    const isSessionUnavailable = taskNav.status === 'missing' || taskNav.status === 'archived';
    const statusLabel = workStatusText(task, t);
    const statusClass = task.verified
      ? 'sl-status-verified'
      : task.hasFailedCheck
        ? 'sl-status-danger'
        : (task.workStatus === 'blocked' || task.workStatus === 'done')
          ? 'sl-status-warn'
          : '';
    const sessionLabelsText = (task.sessionLabels || []).map((s) => s.label).join(' ') || task.primaryLabel;

    return h('article', {
      key: task.id,
      className: `sl-task ${taskStateClass(task)} ${isArchived ? 'is-archived' : ''}`.trim(),
      'data-task-id': task.id,
      'data-task-archived': isArchived ? 'true' : undefined,
      'data-task-running': taskRunning ? 'true' : undefined,
    },
      h('div', { className: 'sl-task-head' },
        h('div', { className: 'sl-task-head-main' },
          h('button', {
            type: 'button',
            className: `sl-task-title ${isSessionUnavailable || isSessionUnlinked ? 'is-unavailable' : ''}`,
            title: isSessionUnlinked
              ? t('task.noSessionTitle')
              : isSessionUnavailable
                ? t('task.sessionUnavailableTitle', {
                    label: task.primaryLabel,
                    reason:
                      taskNav.status === 'archived'
                        ? t('session.reasonArchived')
                        : t('session.reasonMissing'),
                  })
                : t('task.openSessionTitle', { label: taskNav.label || task.primaryLabel }),
            onClick: () =>
              safeOpenSession(task.primarySessionId, {
                fallbackIds: fallbackSessionIds,
                label: task.primaryLabel,
                allowDeleteHint: true,
              }),
          }, task.title),
          h('div', { className: 'sl-task-meta', title: (task.sessionIds || []).join(', ') },
            h('span', null, task.priority),
            sessionLabelsText
              ? [
                  h('span', { key: 'sep-ses' }, '·'),
                  h('span', { key: 'txt-ses' }, sessionLabelsText),
                ]
              : isSessionUnlinked
                ? [
                    h('span', { key: 'sep-manual' }, '·'),
                    h(
                      'span',
                      { key: 'txt-manual', className: 'sl-task-badge' },
                      task.origin === 'manual' ? t('task.manualBadge') : t('task.noSessionTitle')
                    ),
                  ]
                : null,
            h('span', null, '·'),
            h('span', { className: statusClass }, statusLabel),
            taskRunning
              ? [
                  h('span', { key: 'sep-run' }, '·'),
                  h(
                    'span',
                    { key: 'txt-run', className: 'sl-running-badge' },
                    h('span', { className: 'sl-running-dot', 'aria-hidden': 'true' }),
                    h('span', null, t('task.running'))
                  ),
                ]
              : null,
            isArchived
              ? [
                  h('span', { key: 'sep-arch' }, '·'),
                  h('span', { key: 'txt-arch', className: 'sl-task-badge' }, t('task.archivedBadge')),
                ]
              : null,
            isSessionUnavailable
              ? [
                  h('span', { key: 'sep-unavail' }, '·'),
                  h(
                    'span',
                    { key: 'txt-unavail', className: 'sl-session-missing' },
                    taskNav.status === 'archived'
                      ? t('session.badgeArchived')
                      : t('session.badgeDeleted')
                  ),
                ]
              : null,
            task.hasManualOverride
              ? h('span', { className: 'sl-override-chip' }, `· ${t('common.manualOverride')}`)
              : null
          )
        ),
        h('strong', { className: 'sl-task-pct' }, `${task.progressEstimate}%`)
      ),
      h('div', { className: 'sl-deliverable' },
        h('span', { className: 'sl-deliverable-label' }, t('task.nextDeliverableShort')),
        task.nextDeliverable || t('common.tbd')
      ),
      h('div', { className: 'sl-track', 'aria-hidden': 'true' },
        h('span', { className: 'sl-track-fill', style: { width: `${task.progressEstimate}%` } })
      ),
      h('div', { className: 'sl-task-actions' },
        !isArchived && !task.verified && canDispatchFix
          ? h('button', {
              type: 'button',
              className: 'sl-text-btn sl-dispatch-task-btn',
              disabled: busy,
              'aria-expanded': isPickingDispatch,
              'data-dispatch-task': task.id,
              onClick: () => {
                if (isPickingDispatch) {
                  setPickingDispatchTaskId(null);
                  setDispatchTargetSessionId('__new__');
                } else {
                  setEditingTaskId(null);
                  setConfirmDeleteTaskId(null);
                  setPickingDispatchTaskId(task.id);
                  setDispatchTargetSessionId('__new__');
                  void loadWorkspaceContext();
                }
              },
            }, dispatchingTaskId === task.id ? t('task.action.dispatching') : t('task.action.dispatch'))
          : null,
        !isArchived
          ? h('button', {
              type: 'button',
              className: 'sl-text-btn',
              disabled: busy,
              onClick: () => startTaskEdit(task),
            }, t('task.action.edit'))
          : null,
        !isArchived && task.hasManualOverride ? h('button', {
          type: 'button',
          className: 'sl-text-btn',
          disabled: busy,
          onClick: () => runMutation('restoreTask', { taskId: task.id }),
        }, t('common.restoreSessionReport')) : null,
        !isArchived && task.workStatus !== 'done' ? h('button', {
          type: 'button',
          className: 'sl-text-btn',
          disabled: busy,
          onClick: () => runMutation('completeTask', { taskId: task.id }),
        }, t('task.action.complete')) : null,
        !isArchived && !task.verified ? h('button', {
          type: 'button',
          className: 'sl-text-btn',
          disabled: busy,
          onClick: () => runMutation('verifyTask', { taskId: task.id }),
        }, t('task.action.verify')) : null,
        !isArchived && task.verified ? h('button', {
          type: 'button',
          className: 'sl-text-btn',
          disabled: busy,
          onClick: () =>
            runMutation('archiveTask', { taskId: task.id, archived: true }, () => {
              if (editingTaskId === task.id) setEditingTaskId(null);
              if (confirmDeleteTaskId === task.id) setConfirmDeleteTaskId(null);
            }),
        }, t('task.action.archive')) : null,
        isArchived ? h('button', {
          type: 'button',
          className: 'sl-text-btn',
          disabled: busy,
          onClick: () => runMutation('archiveTask', { taskId: task.id, archived: false }),
        }, t('task.action.unarchive')) : null,
        isConfirmingDelete
          ? h('span', { className: 'sl-delete-confirm' },
              h('button', {
                type: 'button',
                className: 'sl-text-btn is-danger',
                disabled: busy,
                onClick: () =>
                  runMutation('deleteTask', { taskId: task.id }, () => {
                    setConfirmDeleteTaskId(null);
                    setNavNotice(null);
                    if (editingTaskId === task.id) setEditingTaskId(null);
                  }),
              }, t('task.action.confirmDelete')),
              h('button', {
                type: 'button',
                className: 'sl-text-btn',
                disabled: busy,
                onClick: () => setConfirmDeleteTaskId(null),
              }, t('common.cancel'))
            )
          : h('button', {
              type: 'button',
              className: 'sl-text-btn',
              disabled: busy,
              onClick: () => {
                setEditingTaskId(null);
                setConfirmDeleteTaskId(task.id);
              },
            }, t('task.action.delete'))
      ),
      isPickingDispatch ? h('div', {
        className: 'sl-dispatch-box',
        'data-dispatch-picker': task.id,
        onKeyDown: (e) => {
          if (e.key === 'Escape') {
            setPickingDispatchTaskId(null);
            setDispatchTargetSessionId('__new__');
          }
        },
      },
        h('span', { className: 'sl-dispatch-label' }, t('task.dispatch.targetLabel')),
        h('select', {
          className: 'sl-observed-link-select',
          'aria-label': t('task.dispatch.targetLabel'),
          value: effectiveDispatchTarget,
          disabled: busy,
          onChange: (e) => setDispatchTargetSessionId(e.target.value),
        },
          h('option', { value: '__new__' }, t('task.dispatch.newSession')),
          dispatchableSessions.map((ses) => {
            const labelText = ses.isCurrent
              ? t('task.dispatch.currentSession', { title: ses.title })
              : `${ses.title} (${ses.label})`;
            return h('option', { key: ses.id, value: ses.id }, labelText);
          })
        ),
        h('div', { className: 'sl-observed-link-btns' },
          h('button', {
            type: 'button',
            className: 'sl-btn sl-btn-compact',
            disabled: busy,
            onClick: () => {
              setPickingDispatchTaskId(null);
              setDispatchTargetSessionId('__new__');
            },
          }, t('common.cancel')),
          h('button', {
            type: 'button',
            className: 'sl-btn-primary sl-btn-compact',
            disabled: busy,
            'data-dispatch-confirm': task.id,
            onClick: () => runTaskSession(task.id, effectiveDispatchTarget),
          }, dispatchingTaskId === task.id ? t('task.action.dispatching') : t('task.dispatch.confirm'))
        )
      ) : null,
      isEditing ? h('div', {
        className: 'sl-editor',
        onKeyDown: (e) => {
          if (e.key === 'Escape') {
            setEditingTaskId(null);
            setTaskEditError('');
          }
        },
      },
        h('div', { className: 'sl-editor-head' },
          h('span', null, t('task.editorTitle')),
          h('strong', null, `${taskDraft.progressEstimate}%`)
        ),
        h('label', { className: 'sl-field' },
          t('task.field.title'),
          h('input', {
            type: 'text',
            'aria-label': t('task.field.title'),
            placeholder: t('task.field.titlePlaceholder'),
            value: taskDraft.title,
            onChange: (e) => {
              setTaskDraft({ ...taskDraft, title: e.target.value });
              if (taskEditError) setTaskEditError('');
            },
            onKeyDown: (e) => {
              if (e.key === 'Enter') {
                e.preventDefault();
                saveTask();
              }
            },
          })
        ),
        h('label', { className: 'sl-field' },
          t('task.field.progressEstimate'),
          h('input', {
            type: 'range',
            min: 0,
            max: 100,
            'aria-label': t('task.field.progressEstimate'),
            value: taskDraft.progressEstimate,
            onChange: (e) => setTaskDraft({ ...taskDraft, progressEstimate: Number(e.target.value) }),
          })
        ),
        h('div', { className: 'sl-field-grid' },
          h('label', { className: 'sl-field' },
            t('task.field.priority'),
            h('select', {
              'aria-label': t('task.field.priority'),
              value: taskDraft.priority,
              onChange: (e) => setTaskDraft({ ...taskDraft, priority: e.target.value }),
            },
              h('option', { value: 'P0' }, 'P0'),
              h('option', { value: 'P1' }, 'P1'),
              h('option', { value: 'P2' }, 'P2')
            )
          ),
          h('label', { className: 'sl-field' },
            t('task.field.nextDeliverable'),
            h('input', {
              type: 'text',
              'aria-label': t('task.field.nextDeliverable'),
              placeholder: t('task.field.nextDeliverablePlaceholder'),
              value: taskDraft.nextDeliverable,
              onChange: (e) => setTaskDraft({ ...taskDraft, nextDeliverable: e.target.value }),
              onKeyDown: (e) => {
                if (e.key === 'Enter') {
                  e.preventDefault();
                  saveTask();
                }
              },
            })
          )
        ),
        taskEditError
          ? h('div', { className: 'sl-editor-note is-error', role: 'alert' }, taskEditError)
          : null,
        h('div', { className: 'sl-editor-note' }, t('task.editorNote')),
        h('div', { className: 'sl-editor-actions' },
          h('button', {
            type: 'button',
            className: 'sl-btn',
            disabled: busy,
            onClick: () => {
              setEditingTaskId(null);
              setTaskEditError('');
            },
          }, t('common.cancel')),
          h('button', { type: 'button', className: 'sl-btn-primary', disabled: busy, onClick: saveTask }, t('task.save'))
        )
      ) : null
    );
  };

  return h('div', { className: 'sl-root', ref: rootRef, 'data-slate-workspace': project.workspacePath || workspacePath, 'data-slate-locale': locale },
    h('header', { className: 'sl-mast' },
      h('h2', { className: 'sl-mast-title' }, t('app.title')),
      h('span', { className: 'sl-workspace-tag', title: project.workspacePath || workspacePath },
        workspaceDisplayName(project.workspacePath || workspacePath, t)
      ),
      h('div', { className: 'sl-mast-actions' },
        hasProjectContent
          ? h('button', {
              type: 'button',
              className: 'sl-text-btn',
              title: t('header.copySummaryTitle'),
              onClick: handleCopySummary,
            }, copySummaryStatus === 'copied' ? t('output.copied') : t('header.copySummary'))
          : null,
        h('button', {
          type: 'button',
          className: 'sl-text-btn sl-refresh',
          disabled: busy || refreshStatus === 'loading',
          'aria-busy': refreshStatus === 'loading' ? 'true' : undefined,
          onClick: handleManualRefresh,
        }, refreshStatus === 'loading'
          ? t('header.refreshing')
          : refreshStatus === 'done'
            ? t('header.refreshed')
            : t('header.refresh')),
        h('button', {
          type: 'button',
          className: 'sl-locale-btn',
          'aria-label': t('header.localeToggleLabel'),
          title: t('header.localeToggleLabel'),
          onClick: () => toggleLocale?.(),
        }, t('header.localeToggle'))
      )
    ),
    error
      ? h('div', { className: 'sl-notice is-error', role: 'alert' }, error)
      : navNoticeText
        ? h('div', { className: 'sl-notice is-warn', role: 'status' },
            h('span', null, navNoticeText),
            h('button', {
              type: 'button',
              className: 'sl-text-btn sl-notice-dismiss',
              onClick: () => setNavNotice(null),
            }, t('common.dismiss'))
          )
        : fixStartedNotice
          ? h('div', { className: 'sl-notice is-confirm', role: 'status' }, t('fix.started'))
          : taskDispatchNotice
            ? h(
                'div',
                { className: 'sl-notice is-confirm', role: 'status' },
                taskDispatchNotice === 'current'
                  ? t('task.dispatchSentCurrent')
                  : taskDispatchNotice === 'existing'
                    ? t('task.dispatchSentExisting')
                    : t('task.dispatchStarted')
              )
            : copySummaryStatus === 'copied'
            ? h('div', { className: 'sl-notice is-confirm', role: 'status' }, t('header.copiedSummary'))
            : refreshStatus === 'done'
              ? h('div', { className: 'sl-notice is-confirm', role: 'status' }, t('header.refreshedNotice', { time: refreshedTime }))
              : sseDegraded
                ? h('div', { className: 'sl-notice is-warn', role: 'status' }, t('header.reconnecting'))
                : h('div', { className: 'sl-notice' }, updatedText),

    exportFallbackText
      ? h('div', { className: 'sl-export-panel' },
          h('div', { className: 'sl-export-panel-head' },
            h('span', null, t('header.copyFallbackTitle')),
            h('button', {
              type: 'button',
              className: 'sl-text-btn sl-notice-dismiss',
              onClick: () => setExportFallbackText(''),
            }, t('common.close'))
          ),
          h('textarea', {
            ref: exportTextareaRef,
            className: 'sl-export-fallback',
            readOnly: true,
            rows: 8,
            'aria-label': t('export.title'),
            value: exportFallbackText,
            onFocus: (e) => e.target.select(),
            onKeyDown: (e) => {
              if (e.key === 'Escape') setExportFallbackText('');
            },
          })
        )
      : null,

    goalEditing
      ? goalEditor
      : h('section', { className: 'sl-goal' },
          h('div', { className: 'sl-kicker' },
            h('span', null, t('goal.sectionTitle')),
            project.hasGoalOverride
              ? h('span', { className: 'sl-override-chip' }, `· ${t('common.manualOverride')}`)
              : null,
            h('div', { className: 'sl-kicker-actions' },
              project.hasGoalOverride ? h('button', {
                type: 'button',
                className: 'sl-text-btn',
                disabled: busy,
                onClick: restoreGoal,
              }, t('common.restoreSessionReport')) : null,
              h('button', {
                type: 'button',
                className: 'sl-text-btn',
                disabled: busy,
                onClick: openGoalEditor,
              }, t('common.edit'))
            )
          ),
          h('h1', { className: `sl-goal-title ${project.goal ? '' : 'sl-goal-empty'}` },
            project.goal || t('goal.empty')
          ),
          (project.acceptanceCriteria || []).length > 0
            ? h('ul', { className: 'sl-criteria-list' },
                project.acceptanceCriteria.map((criterion, idx) => h('li', { key: `${idx}-${criterion}` }, criterion))
              )
            : (!project.goal && tasks.length === 0 && checks.length === 0 && issues.length === 0)
              ? (() => {
                  const historicalTotal = liveSessionSnapshot
                    ? liveSessionSnapshot.totalSessions
                    : (workspaceContext?.totalSessions || 0);
                  const historicalSessions = liveSessionSnapshot
                    ? liveSessionSnapshot.recentSessions
                    : (workspaceContext?.recentSessions || []);
                  const visibleSessions = showAllSessions ? historicalSessions : historicalSessions.slice(0, 3);
                  const hiddenSessionCount = Math.max(0, historicalSessions.length - 3);
                  return h('div', { className: 'sl-bootstrap' },
                    h('p', { className: 'sl-bootstrap-desc' }, t('bootstrap.desc')),
                    (workspaceContext?.git || historicalSessions.length > 0)
                      ? h('div', { className: 'sl-bootstrap-meta' },
                          workspaceContext?.git
                            ? h('div', null, [
                                t('bootstrap.gitBranch', { branch: workspaceContext.git.branch }),
                                workspaceContext.git.latestTag
                                  ? t('bootstrap.gitTag', { tag: workspaceContext.git.latestTag })
                                  : '',
                                workspaceContext.git.dirtyCount > 0
                                  ? t('bootstrap.gitDirty', { count: workspaceContext.git.dirtyCount })
                                  : '',
                              ].filter(Boolean).join(' · '))
                            : null,
                          workspaceContext?.git?.recentCommits?.[0]
                            ? h('div', null, t('bootstrap.gitLatestCommit', {
                                sha: workspaceContext.git.recentCommits[0].sha,
                                subject: workspaceContext.git.recentCommits[0].subject,
                              }))
                            : null,
                          historicalSessions.length > 0
                            ? h('div', { className: 'sl-bootstrap-sessions' },
                                h('div', { className: 'sl-bootstrap-sessions-head' },
                                  h('span', null, t('bootstrap.historySessions', { count: historicalTotal })),
                                  hiddenSessionCount > 0
                                    ? h('button', {
                                        type: 'button',
                                        className: 'sl-text-btn',
                                        onClick: () => setShowAllSessions((prev) => !prev),
                                      }, showAllSessions
                                        ? t('common.collapse')
                                        : t('bootstrap.expandMoreSessions', { count: hiddenSessionCount }))
                                    : null
                                ),
                                h('div', { className: `sl-bootstrap-sessions-list ${showAllSessions ? 'is-expanded' : ''}` },
                                  visibleSessions.map((item) => {
                                    const sessionTitle = item.title || t('session.unnamed', { label: item.label });
                                    return h('button', {
                                      key: item.id,
                                      type: 'button',
                                      className: 'sl-session-chip',
                                      title: `${sessionTitle} (${item.label})`,
                                      onClick: () => safeOpenSession(item.id, { label: item.label }),
                                    },
                                      h('span', { className: 'sl-session-chip-title' }, sessionTitle)
                                    );
                                  })
                                )
                              )
                            : null
                        )
                      : null,
                    h('div', { className: 'sl-bootstrap-actions' },
                      workspaceContext?.canQuickInit
                        ? h('button', {
                            type: 'button',
                            className: 'sl-btn-primary',
                            disabled: busy,
                            'aria-busy': quickInitPending ? 'true' : undefined,
                            onClick: runQuickInit,
                          }, quickInitPending ? t('bootstrap.quickInitializing') : t('bootstrap.quickInit'))
                        : null,
                      h('button', {
                        type: 'button',
                        className: 'sl-btn',
                        disabled: busy,
                        onClick: openGoalEditor,
                      }, t('bootstrap.manualGoal'))
                    ),
                    initStarted ? h('div', { className: 'sl-editor-note' }, t('bootstrap.initStarted')) : null
                  );
                })()
              : h('div', { className: 'sl-editor-note' }, t('goal.emptyCriteria'))
        ),

    h('section', { className: 'sl-summary', 'aria-label': t('summary.ariaLabel') },
      h('div', { className: 'sl-summary-item', 'data-summary-key': 'inProgress' },
        h('strong', null, summary.inProgressCount),
        h('span', null, t('summary.inProgress'))
      ),
      h('div', { className: 'sl-summary-item', 'data-summary-key': 'awaitingAcceptance' },
        h('strong', null, summary.awaitingAcceptanceCount),
        h('span', null, t('summary.awaitingAcceptance'))
      ),
      h('div', { className: 'sl-summary-item', 'data-summary-key': 'openIssues' },
        h('strong', null, summary.openIssuesCount),
        h('span', null, t('summary.openIssues'))
      )
    ),

    project.priorityItem ? h('section', { className: 'sl-focus' },
      h('div', { className: 'sl-focus-head' },
        h('span', null, t('focus.title')),
        h(
          'span',
          { className: 'sl-focus-severity' },
          project.priorityItem.kind === 'check'
            ? t('focus.failedSeverity')
            : project.priorityItem.severity
        )
      ),
      h('p', { className: 'sl-focus-title' }, project.priorityItem.title),
      h('button', {
        type: 'button',
        className: 'sl-focus-link',
        onClick: () => focusPriorityTarget(project.priorityItem),
      }, project.priorityItem.kind === 'check' ? t('focus.viewCheck') : t('focus.viewIssue'))
    ) : null,

    project.latestVerified ? (() => {
      const verifiedTask = tasks.find((tk) => tk.id === project.latestVerified.taskId);
      const latestFallbacks = [...(verifiedTask?.sessionIds || [])].reverse();
      const latestNav = resolveSessionTarget(project.latestVerified.sessionId, latestFallbacks);
      const latestUnlinked = latestNav.status === 'unlinked';
      const latestUnavailable = latestNav.status === 'missing' || latestNav.status === 'archived';
      return h('section', { className: 'sl-latest' },
        h('span', { className: 'sl-latest-label' }, t('latest.title')),
        h('button', {
          type: 'button',
          className: `sl-latest-link ${latestUnavailable || latestUnlinked ? 'is-unavailable' : ''}`,
          title: latestUnlinked
            ? t('task.noSessionTitle')
            : latestUnavailable
              ? t('task.sessionUnavailableTitle', {
                  label: project.latestVerified.sessionLabel || '',
                  reason:
                    latestNav.status === 'archived'
                      ? t('session.reasonArchived')
                      : t('session.reasonMissing'),
                })
              : t('task.openSessionTitle', {
                  label: latestNav.label || project.latestVerified.sessionLabel || '',
                }),
          onClick: () =>
            safeOpenSession(project.latestVerified.sessionId, {
              fallbackIds: latestFallbacks,
              label: project.latestVerified.sessionLabel || '',
              allowDeleteHint: true,
            }),
        }, project.latestVerified.title),
        h('span', { className: 'sl-latest-evidence' }, formatLatestEvidence(project.latestVerified.evidence, t))
      );
    })() : null,

    observedExecutions.length > 0
      ? h('section', { className: 'sl-observed', 'data-slate-observed': 'true' },
          h('button', {
            type: 'button',
            className: 'sl-observed-head-btn',
            'aria-expanded': observedExpanded,
            onClick: () => setObservedExpanded((prev) => !prev),
          },
            h('span', { className: 'sl-group-caret', 'aria-hidden': 'true' }, observedExpanded ? '▾' : '▸'),
            h('span', { className: 'sl-observed-title' }, t('observed.sectionTitle')),
            h('span', { className: 'sl-section-count' }, t('common.itemCount', { count: observedExecutions.length }))
          ),
          observedExpanded
            ? h('div', { className: 'sl-observed-list' },
                observedExecutions.map((obs) => {
                  const isPassed = obs.status === 'passed';
                  const isLinking = linkingObservedId === obs.id;
                  const obsLabel = obs.sourceLabel || formatSessionLabel(obs.sessionId);
                  const obsNav = resolveSessionTarget(obs.sessionId);
                  const obsSourceUnavailable = obsNav.status === 'missing' || obsNav.status === 'archived';
                  const exitText =
                    obs.exitCode !== undefined && obs.exitCode !== null
                      ? t('observed.exitCode', { code: obs.exitCode })
                      : t('observed.exitUnknown');
                  const effectiveLinkTaskId = activeTasks.some((tk) => tk.id === linkTaskId)
                    ? linkTaskId
                    : (orderedActiveTasks[0]?.id || '');

                  return h('article', {
                    key: obs.id,
                    className: `sl-observed-item ${isPassed ? 'is-passed' : 'is-failed'}`,
                    'data-observed-id': obs.id,
                  },
                    h('div', { className: 'sl-observed-meta' },
                      h('span', {
                        className: `sl-observed-status ${isPassed ? 'is-passed' : 'is-failed'}`,
                      },
                        h('span', { 'aria-hidden': 'true' }, isPassed ? '✓' : '×'),
                        h('span', null, isPassed ? t('observed.passed') : t('observed.failed'))
                      ),
                      h('span', { 'aria-hidden': 'true' }, '·'),
                      h('span', null, exitText),
                      obs.sessionId || obsLabel
                        ? [
                            h('span', { key: 'sep-obs-ses', 'aria-hidden': 'true' }, '·'),
                            h('button', {
                              key: 'btn-obs-ses',
                              type: 'button',
                              className: 'sl-text-btn',
                              title: obsSourceUnavailable
                                ? t('session.sourceUnavailable', {
                                    label: obsLabel,
                                    reason:
                                      obsNav.status === 'archived'
                                        ? t('session.statusArchivedShort')
                                        : t('session.statusDeletedShort'),
                                  })
                                : t('session.openSource', { label: obsLabel }),
                              onClick: () => safeOpenSession(obs.sessionId, { label: obsLabel }),
                            }, obsSourceUnavailable
                              ? t('session.sourceUnavailable', {
                                  label: obsLabel,
                                  reason:
                                    obsNav.status === 'archived'
                                      ? t('session.statusArchivedShort')
                                      : t('session.statusDeletedShort'),
                                })
                              : obsLabel),
                          ]
                        : null
                    ),
                    h('div', { className: 'sl-observed-cmd', title: obs.command }, obs.command),
                    obs.outputSummary
                      ? h('div', { className: 'sl-observed-summary' }, obs.outputSummary)
                      : null,
                    h('div', { className: 'sl-observed-actions' },
                      h('button', {
                        type: 'button',
                        className: 'sl-text-btn',
                        disabled: busy,
                        'aria-expanded': isLinking,
                        title: activeTasks.length === 0 ? t('observed.noActiveTasks') : undefined,
                        onClick: () => {
                          if (isLinking) {
                            setLinkingObservedId(null);
                            setLinkTaskId('');
                          } else {
                            setLinkingObservedId(obs.id);
                            setLinkTaskId(orderedActiveTasks[0]?.id || '');
                          }
                        },
                      }, t('observed.linkToTask')),
                      h('button', {
                        type: 'button',
                        className: 'sl-text-btn',
                        disabled: busy,
                        onClick: () =>
                          runMutation('dismissObservedCheck', { observedId: obs.id }, () => {
                            if (linkingObservedId === obs.id) {
                              setLinkingObservedId(null);
                              setLinkTaskId('');
                            }
                          }),
                      }, t('observed.dismiss'))
                    ),
                    isLinking
                      ? h('div', {
                          className: 'sl-observed-link-box',
                          onKeyDown: (e) => {
                            if (e.key === 'Escape') {
                              setLinkingObservedId(null);
                              setLinkTaskId('');
                            }
                          },
                        },
                          orderedActiveTasks.length > 0
                            ? [
                                h('select', {
                                  key: 'sel',
                                  className: 'sl-observed-link-select',
                                  'aria-label': t('observed.selectTaskPlaceholder'),
                                  value: effectiveLinkTaskId,
                                  disabled: busy,
                                  onChange: (e) => setLinkTaskId(e.target.value),
                                },
                                  !effectiveLinkTaskId
                                    ? h('option', { value: '' }, t('observed.selectTaskPlaceholder'))
                                    : null,
                                  orderedActiveTasks.map((tk) =>
                                    h('option', { key: tk.id, value: tk.id }, `${tk.priority} · ${tk.title}`)
                                  )
                                ),
                                h('div', { key: 'btns', className: 'sl-observed-link-btns' },
                                  h('button', {
                                    type: 'button',
                                    className: 'sl-btn sl-btn-compact',
                                    disabled: busy,
                                    onClick: () => {
                                      setLinkingObservedId(null);
                                      setLinkTaskId('');
                                    },
                                  }, t('common.cancel')),
                                  h('button', {
                                    type: 'button',
                                    className: 'sl-btn-primary sl-btn-compact',
                                    disabled: busy || !effectiveLinkTaskId,
                                    onClick: () =>
                                      runMutation(
                                        'attachObservedCheck',
                                        { observedId: obs.id, taskId: effectiveLinkTaskId },
                                        () => {
                                          setLinkingObservedId(null);
                                          setLinkTaskId('');
                                        }
                                      ),
                                  }, t('observed.confirmLink'))
                                ),
                              ]
                            : [
                                h('div', { key: 'empty-hint', className: 'sl-editor-note' }, t('observed.noActiveTasks')),
                                h('div', { key: 'empty-btns', className: 'sl-observed-link-btns' },
                                  h('button', {
                                    type: 'button',
                                    className: 'sl-btn sl-btn-compact',
                                    onClick: () => {
                                      setLinkingObservedId(null);
                                      setLinkTaskId('');
                                    },
                                  }, t('common.cancel')),
                                  h('button', {
                                    type: 'button',
                                    className: 'sl-btn-primary sl-btn-compact',
                                    disabled: true,
                                  }, t('observed.confirmLink'))
                                ),
                              ]
                        )
                      : null,
                    obs.outputRef
                      ? h(OutputViewer, {
                          targetKey: `observed:${obs.id}`,
                          outputRef: obs.outputRef,
                          cache: outputCacheRef.current,
                          t,
                          triggerLabel: t('observed.viewOutput'),
                          onLoadOutput: () =>
                            callRpc('getCheckOutput', {
                              sessionId,
                              workspacePath,
                              observedId: obs.id,
                            }),
                        })
                      : null
                  );
                })
              )
            : null
        )
      : null,

    h('section', { className: 'sl-tasks' },
      h('div', { className: 'sl-section-head' },
        h('h3', null, t('tasks.sectionTitle')),
        h('div', { className: 'sl-section-head-actions' },
          h('span', { className: 'sl-section-count' }, t('common.itemCount', { count: activeTasks.length })),
          h('button', {
            type: 'button',
            className: 'sl-text-btn sl-new-task-btn',
            disabled: busy,
            'aria-expanded': creatingTask,
            onClick: () => {
              setEditingTaskId(null);
              setConfirmDeleteTaskId(null);
              setCreateTaskError('');
              setCreatingTask((prev) => !prev);
            },
          }, t('tasks.newTaskBtn'))
        )
      ),
      showTaskFilter
        ? h('div', { className: 'sl-filter-bar', role: 'group', 'aria-label': t('tasks.filter.ariaLabel') },
            [
              ['active', t('tasks.filter.active')],
              ['all', t('tasks.filter.all')],
              ['verified', t('tasks.filter.verified')],
            ].map(([filterKey, filterLabel]) =>
              h('button', {
                key: filterKey,
                type: 'button',
                className: `sl-filter-btn ${effectiveTaskFilter === filterKey ? 'is-active' : ''}`,
                'aria-pressed': effectiveTaskFilter === filterKey,
                onClick: () => setTaskFilter(filterKey),
              }, filterLabel)
            )
          )
        : null,
      creatingTask
        ? h('div', {
            className: 'sl-editor sl-create-task-editor',
            onKeyDown: (e) => {
              if (e.key === 'Escape') {
                setCreatingTask(false);
                setCreateTaskError('');
              }
            },
          },
            h('div', { className: 'sl-editor-head' }, h('span', null, t('tasks.createFormTitle'))),
            h('label', { className: 'sl-field' },
              t('task.field.title'),
              h('input', {
                type: 'text',
                'aria-label': t('task.field.title'),
                placeholder: t('task.field.titlePlaceholder'),
                value: newTaskDraft.title,
                onChange: (e) => {
                  setNewTaskDraft({ ...newTaskDraft, title: e.target.value });
                  if (createTaskError) setCreateTaskError('');
                },
                onKeyDown: (e) => {
                  if (e.key === 'Enter') {
                    e.preventDefault();
                    submitCreateTask();
                  }
                },
              })
            ),
            h('div', { className: 'sl-field-grid' },
              h('label', { className: 'sl-field' },
                t('task.field.priority'),
                h('select', {
                  'aria-label': t('task.field.priority'),
                  value: newTaskDraft.priority,
                  onChange: (e) => setNewTaskDraft({ ...newTaskDraft, priority: e.target.value }),
                },
                  h('option', { value: 'P0' }, 'P0'),
                  h('option', { value: 'P1' }, 'P1'),
                  h('option', { value: 'P2' }, 'P2')
                )
              ),
              h('label', { className: 'sl-field' },
                t('task.field.nextDeliverable'),
                h('input', {
                  type: 'text',
                  'aria-label': t('task.field.nextDeliverable'),
                  placeholder: t('task.field.nextDeliverablePlaceholder'),
                  value: newTaskDraft.nextDeliverable,
                  onChange: (e) => setNewTaskDraft({ ...newTaskDraft, nextDeliverable: e.target.value }),
                  onKeyDown: (e) => {
                    if (e.key === 'Enter') {
                      e.preventDefault();
                      submitCreateTask();
                    }
                  },
                })
              )
            ),
            createTaskError
              ? h('div', { className: 'sl-editor-note is-error', role: 'alert' }, createTaskError)
              : null,
            h('div', { className: 'sl-editor-actions' },
              h('button', {
                type: 'button',
                className: 'sl-btn',
                disabled: busy,
                onClick: () => {
                  setCreatingTask(false);
                  setCreateTaskError('');
                },
              }, t('common.cancel')),
              h('button', {
                type: 'button',
                className: canDispatchFix ? 'sl-btn' : 'sl-btn-primary',
                disabled: busy,
                onClick: () => submitCreateTask({ dispatchAfter: false }),
              }, t('tasks.createSubmit')),
              canDispatchFix
                ? h('button', {
                    type: 'button',
                    className: 'sl-btn-primary',
                    disabled: busy,
                    'data-create-and-dispatch': 'true',
                    onClick: () => submitCreateTask({ dispatchAfter: true }),
                  }, createDispatchPending ? t('tasks.creatingAndDispatching') : t('tasks.createAndDispatch'))
                : null
            )
          )
        : null,
      activeTasks.length === 0
        ? h('div', { className: 'sl-empty' }, t('tasks.empty'))
        : effectiveTaskFilter === 'active'
          ? (unverifiedActiveTasks.length > 0
              ? h('div', { className: 'sl-timeline' }, unverifiedActiveTasks.map(renderTask))
              : h('div', { className: 'sl-empty' }, t('tasks.emptyFiltered')))
          : effectiveTaskFilter === 'verified'
            ? (verifiedActiveTasks.length > 0
                ? h('div', { className: 'sl-timeline' }, verifiedActiveTasks.map(renderTask))
                : h('div', { className: 'sl-empty' }, t('tasks.emptyFiltered')))
            : shouldCollapseVerified
              ? [
                  unverifiedActiveTasks.length > 0
                    ? h('div', { key: 'active-tl', className: 'sl-timeline' }, unverifiedActiveTasks.map(renderTask))
                    : null,
                  h('div', { key: 'verified-grp', className: 'sl-task-group', 'data-task-group': 'verified' },
                    h('button', {
                      type: 'button',
                      className: 'sl-group-toggle',
                      'aria-expanded': verifiedGroupExpanded,
                      onClick: () => setVerifiedGroupExpanded((prev) => !prev),
                    },
                      h('span', { className: 'sl-group-caret', 'aria-hidden': 'true' }, verifiedGroupExpanded ? '▾' : '▸'),
                      h('span', null, t('tasks.verifiedGroup', { count: verifiedActiveTasks.length }))
                    ),
                    verifiedGroupExpanded
                      ? h('div', { className: 'sl-timeline sl-timeline-nested' }, verifiedActiveTasks.map(renderTask))
                      : null
                  ),
                ]
              : h('div', { className: 'sl-timeline' }, orderedActiveTasks.map(renderTask)),
      archivedTasks.length > 0
        ? h('div', { className: 'sl-task-group', 'data-task-group': 'archived' },
            h('button', {
              type: 'button',
              className: 'sl-group-toggle',
              'aria-expanded': archivedGroupExpanded,
              onClick: () => setArchivedGroupExpanded((prev) => !prev),
            },
              h('span', { className: 'sl-group-caret', 'aria-hidden': 'true' }, archivedGroupExpanded ? '▾' : '▸'),
              h('span', null, t('tasks.archivedGroup', { count: archivedTasks.length }))
            ),
            archivedGroupExpanded
              ? h('div', { className: 'sl-timeline sl-timeline-nested sl-timeline-archived' }, archivedTasks.map(renderTask))
              : null
          )
        : null
    ),

    h('section', { className: 'sl-section-rule' },
      h('div', { className: 'sl-section-head' },
        h('h3', null, t('checks.sectionTitle')),
        h('span', { className: 'sl-section-count' }, t('common.itemCount', { count: checks.length }))
      ),
      checks.length > 0
        ? checks.map((check) => {
            const expanded = openCheckId === check.id;
            const isConfirmingCheckDelete = confirmDeleteCheckId === check.id;
            const checkNav = resolveSessionTarget(check.sourceSessionId);
            const checkSourceUnavailable = checkNav.status === 'missing' || checkNav.status === 'archived';
            const checkFixKey = `check:${check.id}`;
            return h('div', {
              key: check.id,
              className: `sl-list-row sl-check is-${check.state}`,
              'data-check-id': check.id,
            },
              h('button', {
                type: 'button',
                className: 'sl-row-trigger',
                'aria-expanded': expanded,
                onClick: () => {
                  setOpenCheckId(expanded ? null : check.id);
                  if (expanded || (confirmDeleteCheckId && confirmDeleteCheckId !== check.id)) {
                    setConfirmDeleteCheckId(null);
                  }
                },
              },
                h('span', { className: 'sl-check-glyph', 'aria-hidden': 'true' }, checkGlyph(check.state)),
                h('span', { className: 'sl-row-title', title: check.title }, check.title),
                h('span', { className: 'sl-row-label' }, checkStateLabel(check, t))
              ),
              expanded ? h('div', { className: 'sl-detail-panel' },
                h('div', { className: 'sl-detail-summary' }, check.outputSummary || t('checks.noSummary')),
                check.command
                  ? h('div', { className: 'sl-code-line', title: check.command }, check.command)
                  : null,
                h('div', { className: 'sl-detail-meta' },
                  check.exitCode !== undefined && check.exitCode !== null
                    ? h('span', null, t('checks.exitCode', { code: check.exitCode }))
                    : null,
                  check.sourceSessionId || check.sourceLabel
                    ? h('button', {
                        type: 'button',
                        className: 'sl-text-btn',
                        onClick: () => safeOpenSession(check.sourceSessionId, { label: check.sourceLabel }),
                      }, checkSourceUnavailable
                        ? t('session.sourceUnavailable', {
                            label: check.sourceLabel,
                            reason:
                              checkNav.status === 'archived'
                                ? t('session.statusArchivedShort')
                                : t('session.statusDeletedShort'),
                          })
                        : t('session.openSource', { label: check.sourceLabel }))
                    : null
                ),
                h('div', { className: 'sl-detail-actions' },
                  check.state === 'failed' && canDispatchFix
                    ? h('button', {
                        type: 'button',
                        className: 'sl-btn sl-btn-compact',
                        disabled: busy,
                        'data-fix-target': checkFixKey,
                        onClick: () => runFixSession({ checkId: check.id }),
                      }, dispatchingFixKey === checkFixKey ? t('fix.dispatching') : t('fix.action'))
                    : null,
                  isConfirmingCheckDelete
                    ? h('span', { className: 'sl-delete-confirm' },
                        h('button', {
                          type: 'button',
                          className: 'sl-text-btn is-danger',
                          disabled: busy,
                          'data-delete-check-confirm': check.id,
                          onClick: () =>
                            runMutation('deleteCheck', { checkId: check.id }, () => {
                              setConfirmDeleteCheckId(null);
                              if (openCheckId === check.id) setOpenCheckId(null);
                            }),
                        }, t('checks.confirmDelete')),
                        h('button', {
                          type: 'button',
                          className: 'sl-text-btn',
                          disabled: busy,
                          onClick: () => setConfirmDeleteCheckId(null),
                        }, t('common.cancel'))
                      )
                    : h('button', {
                        type: 'button',
                        className: 'sl-text-btn',
                        disabled: busy,
                        'data-delete-check': check.id,
                        onClick: () => setConfirmDeleteCheckId(check.id),
                      }, t('checks.delete'))
                ),
                check.outputRef
                  ? h(OutputViewer, {
                      targetKey: `check:${check.id}`,
                      outputRef: check.outputRef,
                      cache: outputCacheRef.current,
                      t,
                      onLoadOutput: () =>
                        callRpc('getCheckOutput', {
                          sessionId,
                          workspacePath,
                          checkId: check.id,
                        }),
                    })
                  : null
              ) : null
            );
          })
        : h('div', { className: 'sl-empty' }, t('checks.empty'))
    ),

    h('section', { className: 'sl-section-rule' },
      h('div', { className: 'sl-section-head' },
        h('h3', null, t('issues.sectionTitle')),
        h('span', { className: 'sl-section-count' }, t('issues.openCount', { count: summary.openIssuesCount }))
      ),
      issues.length > 0
        ? issues.map((issue) => {
            const expanded = openIssueId === issue.id;
            const isConfirmingIssueDelete = confirmDeleteIssueId === issue.id;
            const isHigh = issue.severity === 'P0' || issue.severity === 'P1';
            const issueNav = resolveSessionTarget(issue.sourceSessionId);
            const issueSourceUnavailable = issueNav.status === 'missing' || issueNav.status === 'archived';
            const issueFixKey = `issue:${issue.id}`;
            return h('div', {
              key: issue.id,
              className: `sl-list-row sl-issue ${issue.status === 'resolved' ? 'is-resolved' : ''}`,
              'data-issue-id': issue.id,
            },
              h('button', {
                type: 'button',
                className: 'sl-row-trigger',
                'aria-expanded': expanded,
                onClick: () => {
                  setOpenIssueId(expanded ? null : issue.id);
                  if (expanded || (confirmDeleteIssueId && confirmDeleteIssueId !== issue.id)) {
                    setConfirmDeleteIssueId(null);
                  }
                },
              },
                h('span', { className: `sl-issue-sev ${isHigh && issue.status === 'open' ? 'is-high' : 'is-low'}` }, issue.severity),
                h('span', { className: 'sl-row-title', title: issue.title }, issue.title),
                h('span', { className: 'sl-row-label' }, issue.status === 'resolved' ? t('issues.statusResolved') : t('issues.details'))
              ),
              expanded ? h('div', { className: 'sl-detail-panel' },
                h('div', { className: 'sl-detail-summary' }, issue.detail || t('issues.noDetail')),
                h('div', { className: 'sl-detail-meta' },
                  issue.taskTitle ? h('span', null, t('issues.linkedTask', { title: issue.taskTitle })) : null,
                  issue.sourceSessionId || issue.sourceLabel
                    ? h('button', {
                        type: 'button',
                        className: 'sl-text-btn',
                        onClick: () => safeOpenSession(issue.sourceSessionId, { label: issue.sourceLabel }),
                      }, issueSourceUnavailable
                        ? t('session.sourceUnavailable', {
                            label: issue.sourceLabel,
                            reason:
                              issueNav.status === 'archived'
                                ? t('session.statusArchivedShort')
                                : t('session.statusDeletedShort'),
                          })
                        : t('session.openSource', { label: issue.sourceLabel }))
                    : null,
                  h('button', {
                    type: 'button',
                    className: 'sl-text-btn',
                    disabled: busy,
                    onClick: () => runMutation('setIssueStatus', {
                      issueId: issue.id,
                      status: issue.status === 'resolved' ? 'open' : 'resolved',
                    }),
                  }, issue.status === 'resolved' ? t('issues.reopen') : t('issues.resolve'))
                ),
                h('div', { className: 'sl-detail-actions' },
                  issue.status === 'open' && canDispatchFix
                    ? h('button', {
                        type: 'button',
                        className: 'sl-btn sl-btn-compact',
                        disabled: busy,
                        'data-fix-target': issueFixKey,
                        onClick: () => runFixSession({ issueId: issue.id }),
                      }, dispatchingFixKey === issueFixKey ? t('fix.dispatching') : t('fix.action'))
                    : null,
                  isConfirmingIssueDelete
                    ? h('span', { className: 'sl-delete-confirm' },
                        h('button', {
                          type: 'button',
                          className: 'sl-text-btn is-danger',
                          disabled: busy,
                          'data-delete-issue-confirm': issue.id,
                          onClick: () =>
                            runMutation('deleteIssue', { issueId: issue.id }, () => {
                              setConfirmDeleteIssueId(null);
                              if (openIssueId === issue.id) setOpenIssueId(null);
                            }),
                        }, t('issues.confirmDelete')),
                        h('button', {
                          type: 'button',
                          className: 'sl-text-btn',
                          disabled: busy,
                          onClick: () => setConfirmDeleteIssueId(null),
                        }, t('common.cancel'))
                      )
                    : h('button', {
                        type: 'button',
                        className: 'sl-text-btn',
                        disabled: busy,
                        'data-delete-issue': issue.id,
                        onClick: () => setConfirmDeleteIssueId(issue.id),
                      }, t('issues.delete'))
                )
              ) : null
            );
          })
        : h('div', { className: 'sl-empty' }, t('issues.empty'))
    ),

    ((project.activityEntries && project.activityEntries.length > 0) || (project.activity || []).length > 0)
      ? h('section', { className: 'sl-activity' },
          h('h3', null, t('activity.sectionTitle')),
          (project.activityEntries && project.activityEntries.length > 0
            ? project.activityEntries
            : (project.activity || []).map((text) => ({ text }))
          ).map((entry, idx) => {
            const kind = entry && typeof entry === 'object' ? entry.kind : '';
            const params = entry && typeof entry === 'object' && entry.params ? entry.params : {};
            const key = kind ? `activity.event.${kind}` : '';
            const hasKey = Boolean(key && SLATE_I18N.zh && Object.prototype.hasOwnProperty.call(SLATE_I18N.zh, key));
            const label = params.label ? String(params.label) : '';
            const prefix = label ? (locale === 'en' ? `${label}: ` : `${label}：`) : '';
            const display = hasKey
              ? t(key, { ...params, prefix })
              : (entry && typeof entry === 'object' ? entry.text : String(entry || ''));
            return h('div', { key: `${idx}-${display}`, className: 'sl-activity-item', title: display }, display);
          })
        )
      : null
  );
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
  }, 'dsh-slate: monochrome sidebar styles');

  // Client-side locale store: localStorage -> host ctx.locale -> <html lang> -> navigator.language -> 'zh'
  let hostLocale = ctx.get?.('locale')?.getSnapshot?.()?.active || '';
  let storedLocale = readStoredLocale();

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
  const setLocale = (next) => {
    const normalized = SLATE_I18N.normalizeLocale(next);
    if (!normalized) return;
    storedLocale = normalized;
    writeStoredLocale(normalized);
    notifyLocaleChange();
  };
  const toggleLocale = () => {
    setLocale(currentLocale === 'zh' ? 'en' : 'zh');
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
      if (res?.error?.details) err.details = res.error.details;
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

  const requestWidth = (width) => {
    if (typeof ctx.layout?.requestRightbarWidth === 'function') {
      const handle = ctx.layout.requestRightbarWidth(width);
      return () => handle?.dispose?.();
    }
    if (!initialWidthApplied) {
      initialWidthApplied = true;
      ctx.layout?.panels?.setRightbar?.(width);
    }
  };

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
              callRpc,
              openSession,
              requestWidth,
              isLiveHttp,
              getLocale,
              subscribeLocale,
              setLocale,
              toggleLocale,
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
    return module.exports;
  }
});
