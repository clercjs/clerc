import type { PropType } from "vue";
import { computed, defineComponent, h, nextTick, ref, watch } from "vue";

import type { ActivePrompt } from "./runtime.ts";

export const PromptWidget = defineComponent({
  name: "PromptWidget",
  props: {
    prompt: {
      type: Object as PropType<ActivePrompt>,
      required: true,
    },
    isZh: {
      type: Boolean,
      required: true,
    },
    autoFocus: {
      type: Boolean,
      default: false,
    },
  },
  emits: {
    interact: () => true,
  },
  setup(props, { emit }) {
    const widgetEl = ref<HTMLElement | null>(null);
    const inputEl = ref<HTMLInputElement | null>(null);
    const cursor = ref(0);
    const confirmVal = ref(true);
    const textVal = ref("");
    const queryVal = ref("");
    const selectedSet = ref<string[]>([]);
    const errorMsg = ref<string | undefined>(undefined);
    const isValidating = ref(false);

    const enabledIndices = (
      opts: readonly { readonly disabled?: boolean }[],
    ): number[] =>
      opts
        .map((opt, idx) => (opt.disabled ? -1 : idx))
        .filter((idx) => idx >= 0);

    function moveCursor(delta: 1 | -1, len: number, skipDisabled = false) {
      if (len <= 0) {
        return;
      }
      if (!skipDisabled) {
        cursor.value = (cursor.value + delta + len) % len;

        return;
      }
      const opts = props.prompt.options ?? [];
      for (let step = 1; step <= len; step++) {
        const next = (cursor.value + delta * step + len) % len;
        if (!opts[next]?.disabled) {
          cursor.value = next;

          return;
        }
      }
    }

    const filteredAutocomplete = computed(() => {
      const opts = props.prompt.options ?? [];
      const q = queryVal.value.trim().toLowerCase();
      if (!q) {
        return opts;
      }

      return opts.filter(
        (opt) =>
          opt.label.toLowerCase().includes(q) ||
          opt.value.toLowerCase().includes(q) ||
          (opt.hint?.toLowerCase().includes(q) ?? false),
      );
    });

    watch(
      () => props.prompt,
      (next) => {
        errorMsg.value = undefined;
        isValidating.value = false;
        if (next.kind === "select") {
          const opts = next.options ?? [];
          const initIdx =
            typeof next.initialValue === "string"
              ? opts.findIndex(
                  (o) => o.value === next.initialValue && !o.disabled,
                )
              : -1;
          cursor.value =
            initIdx >= 0 ? initIdx : (enabledIndices(opts)[0] ?? 0);
        } else if (next.kind === "multiselect") {
          const opts = next.options ?? [];
          cursor.value = enabledIndices(opts)[0] ?? 0;
          selectedSet.value = [...(next.initialValues ?? [])];
        } else if (next.kind === "confirm") {
          confirmVal.value = next.initialValue !== false;
        } else if (next.kind === "autocomplete") {
          queryVal.value = "";
          cursor.value = 0;
        } else {
          textVal.value =
            typeof next.initialValue === "string" ? next.initialValue : "";
        }
        if (props.autoFocus) {
          void nextTick(() => {
            if (
              next.kind === "text" ||
              next.kind === "password" ||
              next.kind === "autocomplete"
            ) {
              inputEl.value?.focus({ preventScroll: true });
            } else {
              widgetEl.value?.focus({ preventScroll: true });
            }
          });
        }
      },
      { immediate: true },
    );

    watch(filteredAutocomplete, (list) => {
      if (cursor.value >= list.length) {
        cursor.value = Math.max(0, list.length - 1);
      }
    });

    async function trySubmit(val: string | boolean | readonly string[]) {
      if (isValidating.value) {
        return;
      }
      const { prompt } = props;
      if (
        prompt.kind === "multiselect" &&
        prompt.required !== false &&
        Array.isArray(val) &&
        val.length === 0
      ) {
        errorMsg.value = props.isZh
          ? "请至少选择一项"
          : "Please select at least one option";

        return;
      }
      if (prompt.validate) {
        isValidating.value = true;
        try {
          const msg = await prompt.validate(val);
          if (msg) {
            errorMsg.value = msg;

            return;
          }
        } finally {
          isValidating.value = false;
        }
      }
      errorMsg.value = undefined;
      emit("interact");
      prompt.submit(val);
    }

    function toggleSelected(value: string) {
      errorMsg.value = undefined;
      selectedSet.value = selectedSet.value.includes(value)
        ? selectedSet.value.filter((v) => v !== value)
        : [...selectedSet.value, value];
    }

    return () => {
      const { prompt, isZh } = props;
      const hasError = Boolean(errorMsg.value);

      const header = h("div", { class: "term-log pg-pwidget-head" }, [
        hasError
          ? h("span", { class: "term-gutter t-red" }, "error")
          : isValidating.value
            ? h("span", { class: "term-gutter t-muted" }, "wait")
            : h("span", { class: "term-gutter pg-pwidget-ask" }, " ask "),
        h("span", { class: "term-body pg-pwidget-head-body" }, [
          h("span", { class: "t-bold" }, prompt.message),
          h(
            "button",
            {
              type: "button",
              class: "pg-pwidget-cancel",
              onClick: () => prompt.cancel(),
            },
            isZh ? "Esc 取消" : "Esc cancel",
          ),
        ]),
      ]);

      function wrapRail(
        rows: ReturnType<typeof h>[],
        footer?: string,
      ): ReturnType<typeof h> {
        const tail = isValidating.value
          ? [h("div", { class: "term-rail-line t-faint" }, "Validating...")]
          : hasError
            ? [h("div", { class: "term-rail-line t-red" }, errorMsg.value)]
            : footer
              ? [h("div", { class: "term-rail-line t-faint" }, footer)]
              : [];

        return h("div", { class: "term-rail-row" }, [
          h("span", { "class": "term-gutter", "aria-hidden": "true" }),
          h("div", { class: ["term-rail", { "is-error": hasError }] }, [
            ...rows,
            ...tail,
          ]),
        ]);
      }

      if (prompt.kind === "select") {
        const opts = prompt.options ?? [];

        return h(
          "div",
          {
            "ref": widgetEl,
            "class": "pg-pwidget",
            "tabindex": 0,
            "role": "radiogroup",
            "aria-label": prompt.message,
            "onKeydown": (e: KeyboardEvent) => {
              const ctrl = e.ctrlKey && !e.metaKey && !e.altKey;
              const k = e.key.toLowerCase();
              if (
                e.key === "ArrowDown" ||
                e.key === "ArrowRight" ||
                k === "j" ||
                (ctrl && k === "n")
              ) {
                e.preventDefault();
                e.stopPropagation();
                moveCursor(1, opts.length, true);
              } else if (
                e.key === "ArrowUp" ||
                e.key === "ArrowLeft" ||
                k === "k" ||
                (ctrl && k === "p")
              ) {
                e.preventDefault();
                e.stopPropagation();
                moveCursor(-1, opts.length, true);
              } else if (
                e.key === "Enter" ||
                e.key === " " ||
                (ctrl && k === "y")
              ) {
                e.preventDefault();
                const picked = opts[cursor.value];
                if (picked && !picked.disabled) {
                  void trySubmit(picked.value);
                }
              } else if (
                e.key === "Escape" ||
                k === "q" ||
                (ctrl && (e.key === "[" || k === "c"))
              ) {
                e.preventDefault();
                prompt.cancel();
              }
            },
          },
          [
            header,
            wrapRail(
              opts.map((opt, idx) => {
                const isActive = idx === cursor.value && !opt.disabled;

                return h(
                  "button",
                  {
                    "key": opt.value,
                    "type": "button",
                    "role": "radio",
                    "disabled": opt.disabled,
                    "aria-checked": isActive,
                    "class": [
                      "pg-pwidget-opt",
                      { active: isActive, disabled: opt.disabled },
                    ],
                    "onMouseenter": () => {
                      if (!opt.disabled) {
                        cursor.value = idx;
                      }
                    },
                    "onClick": () => {
                      if (!opt.disabled) {
                        void trySubmit(opt.value);
                      }
                    },
                  },
                  [
                    h(
                      "span",
                      { class: isActive ? "t-bold" : "t-faint" },
                      isActive ? "●" : "○",
                    ),
                    h(
                      "span",
                      {
                        class: opt.disabled
                          ? "t-faint"
                          : isActive
                            ? "t-bold pg-pwidget-label"
                            : "t-muted pg-pwidget-label",
                      },
                      ` ${opt.label}`,
                    ),
                    opt.hint && (isActive || opt.disabled)
                      ? h(
                          "span",
                          { class: opt.disabled ? "t-faint" : "t-muted" },
                          `  ${opt.hint}`,
                        )
                      : null,
                  ],
                );
              }),
            ),
          ],
        );
      }

      if (prompt.kind === "multiselect") {
        const opts = prompt.options ?? [];

        return h(
          "div",
          {
            "ref": widgetEl,
            "class": "pg-pwidget",
            "tabindex": 0,
            "role": "group",
            "aria-label": prompt.message,
            "onKeydown": (e: KeyboardEvent) => {
              const ctrl = e.ctrlKey && !e.metaKey && !e.altKey;
              const k = e.key.toLowerCase();
              if (e.key === "ArrowDown" || k === "j" || (ctrl && k === "n")) {
                e.preventDefault();
                e.stopPropagation();
                moveCursor(1, opts.length, true);
              } else if (
                e.key === "ArrowUp" ||
                k === "k" ||
                (ctrl && k === "p")
              ) {
                e.preventDefault();
                e.stopPropagation();
                moveCursor(-1, opts.length, true);
              } else if (e.key === " ") {
                e.preventDefault();
                const picked = opts[cursor.value];
                if (picked && !picked.disabled) {
                  toggleSelected(picked.value);
                }
              } else if (e.key === "Enter" || (ctrl && k === "y")) {
                e.preventDefault();
                void trySubmit(selectedSet.value);
              } else if (
                e.key === "Escape" ||
                k === "q" ||
                (ctrl && (e.key === "[" || k === "c"))
              ) {
                e.preventDefault();
                prompt.cancel();
              }
            },
          },
          [
            header,
            wrapRail([
              ...opts.map((opt, idx) => {
                const isActive = idx === cursor.value && !opt.disabled;
                const isSelected = selectedSet.value.includes(opt.value);

                return h(
                  "button",
                  {
                    "key": opt.value,
                    "type": "button",
                    "role": "checkbox",
                    "disabled": opt.disabled,
                    "aria-checked": isSelected,
                    "class": [
                      "pg-pwidget-opt",
                      { active: isActive, disabled: opt.disabled },
                    ],
                    "onMouseenter": () => {
                      if (!opt.disabled) {
                        cursor.value = idx;
                      }
                    },
                    "onClick": () => {
                      if (!opt.disabled) {
                        cursor.value = idx;
                        toggleSelected(opt.value);
                      }
                    },
                  },
                  [
                    h(
                      "span",
                      {
                        class: opt.disabled
                          ? "t-faint"
                          : isSelected
                            ? "t-green"
                            : isActive
                              ? "t-bold"
                              : "t-faint",
                      },
                      isSelected ? "■" : "□",
                    ),
                    h(
                      "span",
                      {
                        class: opt.disabled
                          ? "t-faint"
                          : isActive
                            ? "t-bold pg-pwidget-label"
                            : isSelected
                              ? "pg-pwidget-label"
                              : "t-muted pg-pwidget-label",
                      },
                      ` ${opt.label}`,
                    ),
                    opt.hint && (isActive || opt.disabled)
                      ? h(
                          "span",
                          { class: opt.disabled ? "t-faint" : "t-muted" },
                          `  ${opt.hint}`,
                        )
                      : null,
                  ],
                );
              }),
              h("div", { class: "pg-pwidget-footer-row" }, [
                h("span", { class: "t-faint" }, "space select · enter submit"),
                h(
                  "button",
                  {
                    type: "button",
                    class: "pg-pwidget-submit",
                    onClick: () => {
                      void trySubmit(selectedSet.value);
                    },
                  },
                  "Enter ↵",
                ),
              ]),
            ]),
          ],
        );
      }

      if (prompt.kind === "confirm") {
        const activeText = prompt.active ?? "Yes";
        const inactiveText = prompt.inactive ?? "No";

        return h(
          "div",
          {
            "ref": widgetEl,
            "class": "pg-pwidget",
            "tabindex": 0,
            "role": "radiogroup",
            "aria-label": prompt.message,
            "onKeydown": (e: KeyboardEvent) => {
              const ctrl = e.ctrlKey && !e.metaKey && !e.altKey;
              const k = e.key.toLowerCase();
              if (
                e.key === "ArrowLeft" ||
                e.key === "ArrowRight" ||
                k === "h" ||
                k === "l" ||
                k === "j" ||
                k === "k" ||
                (ctrl && (k === "n" || k === "p"))
              ) {
                e.preventDefault();
                confirmVal.value = !confirmVal.value;
              } else if (ctrl && k === "y") {
                e.preventDefault();
                void trySubmit(confirmVal.value);
              } else if (k === "y") {
                e.preventDefault();
                void trySubmit(true);
              } else if (k === "n") {
                e.preventDefault();
                void trySubmit(false);
              } else if (e.key === "Enter") {
                e.preventDefault();
                void trySubmit(confirmVal.value);
              } else if (
                e.key === "Escape" ||
                (ctrl && (e.key === "[" || k === "c"))
              ) {
                e.preventDefault();
                prompt.cancel();
              }
            },
          },
          [
            header,
            wrapRail([
              h("div", { class: "pg-pwidget-confirm" }, [
                h(
                  "button",
                  {
                    "type": "button",
                    "role": "radio",
                    "aria-checked": confirmVal.value,
                    "class": [
                      "pg-pwidget-choice",
                      { active: confirmVal.value },
                    ],
                    "onMouseenter": () => {
                      confirmVal.value = true;
                    },
                    "onClick": () => {
                      void trySubmit(true);
                    },
                  },
                  [
                    h(
                      "span",
                      { class: confirmVal.value ? "t-bold" : "t-faint" },
                      confirmVal.value ? "●" : "○",
                    ),
                    h(
                      "span",
                      { class: confirmVal.value ? "t-bold" : "t-muted" },
                      ` ${activeText}`,
                    ),
                  ],
                ),
                h("span", { class: "t-faint" }, "  /  "),
                h(
                  "button",
                  {
                    "type": "button",
                    "role": "radio",
                    "aria-checked": !confirmVal.value,
                    "class": [
                      "pg-pwidget-choice",
                      { active: !confirmVal.value },
                    ],
                    "onMouseenter": () => {
                      confirmVal.value = false;
                    },
                    "onClick": () => {
                      void trySubmit(false);
                    },
                  },
                  [
                    h(
                      "span",
                      { class: confirmVal.value ? "t-faint" : "t-bold" },
                      confirmVal.value ? "○" : "●",
                    ),
                    h(
                      "span",
                      { class: confirmVal.value ? "t-muted" : "t-bold" },
                      ` ${inactiveText}`,
                    ),
                  ],
                ),
              ]),
            ]),
          ],
        );
      }

      if (prompt.kind === "autocomplete") {
        const list = filteredAutocomplete.value;

        return h("div", { class: "pg-pwidget" }, [
          header,
          wrapRail([
            h("div", { class: "pg-pwidget-textrow" }, [
              h("span", { class: hasError ? "t-red" : "t-bold" }, "›"),
              h("input", {
                ref: inputEl,
                type: "text",
                class: "pg-pwidget-input",
                value: queryVal.value,
                placeholder: prompt.placeholder ?? "",
                onInput: (e: Event) => {
                  queryVal.value = (e.target as HTMLInputElement).value;
                  errorMsg.value = undefined;
                },
                onKeydown: (e: KeyboardEvent) => {
                  if (e.key === "ArrowDown") {
                    e.preventDefault();
                    moveCursor(1, list.length);
                  } else if (e.key === "ArrowUp") {
                    e.preventDefault();
                    moveCursor(-1, list.length);
                  } else if (e.key === "Enter") {
                    e.preventDefault();
                    const picked = list[cursor.value];
                    if (picked) {
                      void trySubmit(picked.value);
                    }
                  } else if (e.key === "Escape") {
                    e.preventDefault();
                    prompt.cancel();
                  }
                },
              }),
            ]),
            ...(list.length === 0
              ? [h("div", { class: "term-rail-line t-faint" }, "No matches")]
              : list.map((opt, idx) => {
                  const isActive = idx === cursor.value;

                  return h(
                    "button",
                    {
                      key: opt.value,
                      type: "button",
                      class: ["pg-pwidget-opt", { active: isActive }],
                      onMouseenter: () => {
                        cursor.value = idx;
                      },
                      onClick: () => {
                        void trySubmit(opt.value);
                      },
                    },
                    [
                      h(
                        "span",
                        { class: isActive ? "t-bold" : "t-faint" },
                        isActive ? "●" : "○",
                      ),
                      h(
                        "span",
                        {
                          class: isActive
                            ? "t-bold pg-pwidget-label"
                            : "t-muted pg-pwidget-label",
                        },
                        ` ${opt.label}`,
                      ),
                      isActive && opt.hint
                        ? h("span", { class: "t-muted" }, `  ${opt.hint}`)
                        : null,
                    ],
                  );
                })),
          ]),
        ]);
      }

      const isPassword = prompt.kind === "password";

      return h("div", { class: "pg-pwidget" }, [
        header,
        wrapRail([
          h("div", { class: "pg-pwidget-textrow" }, [
            h("span", { class: hasError ? "t-red" : "t-bold" }, "›"),
            h("input", {
              ref: inputEl,
              type: isPassword ? "password" : "text",
              class: "pg-pwidget-input",
              value: textVal.value,
              placeholder: prompt.placeholder ?? "",
              onInput: (e: Event) => {
                textVal.value = (e.target as HTMLInputElement).value;
                errorMsg.value = undefined;
              },
              onKeydown: (e: KeyboardEvent) => {
                if (e.key === "Enter") {
                  e.preventDefault();
                  void trySubmit(textVal.value);
                } else if (e.key === "Escape") {
                  e.preventDefault();
                  prompt.cancel();
                }
              },
            }),
            h(
              "button",
              {
                type: "button",
                class: "pg-pwidget-submit",
                onClick: () => {
                  void trySubmit(textVal.value);
                },
              },
              "Enter ↵",
            ),
          ]),
        ]),
      ]);
    };
  },
});
