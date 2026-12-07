/* eslint-disable no-template-curly-in-string -- Generated shell scripts use literal ${...} parameter expansion */
import { ShellCompDirective } from "../directives";
import type {
  StaticCandidate,
  StaticCompletionSpec,
  StaticNodeSpec,
  StaticValueSpec,
} from "../spec";
import {
  collectFlagCandidates,
  hasPositionalValues,
  shQuote,
  shortStartCharPattern,
  shortStartPattern,
} from "./utils";

const candidateExpr = (item: StaticCandidate): string =>
  item.description
    ? `${shQuote(item.value)}$'\\t'${shQuote(item.description)}`
    : shQuote(item.value);

function emitValueBody(spec: StaticValueSpec, indent: string): string[] {
  if (spec.kind === "dynamic") {
    return [`${indent}_val_kind=dynamic`];
  }
  if (spec.kind === "none") {
    return [`${indent}_val_kind=none`];
  }

  return [
    `${indent}_val_kind=static`,
    `${indent}_val_dir=${spec.directive}`,
    spec.candidates.length > 0
      ? `${indent}_val_items=(${spec.candidates.map(candidateExpr).join(" ")})`
      : `${indent}_val_items=()`,
  ];
}

export function emitPosixCore(
  spec: StaticCompletionSpec,
  dialect: "bash" | "zsh",
): string[] {
  const { fn, nodes } = spec;
  const p = `__${fn}`;
  const isZsh = dialect === "zsh";
  const nodesWithConflicts = nodes.filter((n) => n.conflictGroups.length > 0);
  const stopNodes = nodes.filter((n) => n.stopParsing !== "none");
  const hasDynamicStop = stopNodes.some((n) => n.stopParsing === "dynamic");
  const helpNode = nodes.find((n) => n.isBuiltinHelp);
  const disabledNodes = nodes.filter((n) => n.positionalsDisabled);

  const i0 = isZsh ? 1 : 0;
  const j0 = isZsh ? 2 : 1;
  const cmp = isZsh ? "<=" : "<";
  const arrLen = (name: string): string =>
    isZsh ? `\${#${name}}` : `\${#${name}[@]}`;
  const arrAt = (name: string, idx: string): string =>
    isZsh ? `\${${name}[$${idx}]}` : `\${${name}[${idx}]}`;
  const arrNext = (name: string): string =>
    isZsh ? `\${${name}[$(( _i + 1 ))]}` : `\${${name}[_i+1]}`;
  const arrCopy = (name: string): string =>
    isZsh ? `"\${(@)${name}}"` : `"\${${name}[@]}"`;
  const arrRest = (name: string): string =>
    isZsh ? `"\${(@)${name}[$_i,-1]}"` : `"\${${name}[@]:_i}"`;
  const strFrom2 = (name: string): string =>
    isZsh ? `\${${name}[3,-1]}` : `\${${name}:2}`;
  const strAt1 = (name: string): string =>
    isZsh ? `\${${name}[2]}` : `\${${name}:1:1}`;
  const strAt = (name: string, j: string): string =>
    isZsh ? `\${${name}[$${j}]}` : `\${${name}:${j}:1}`;
  const hasMore = (idx: string, len: string): string =>
    isZsh ? `${idx} < ${len}` : `${idx} + 1 < ${len}`;
  const isLast = (idx: string, len: string): string =>
    isZsh ? `${idx} == ${len}` : `${idx} == ${len} - 1`;

  const stopCase =
    stopNodes.length > 0
      ? `\n    case "$_node" in\n${stopNodes.map((node) => `        ${node.id}) _stop=${shQuote(node.stopParsing)} ;;`).join("\n")}\n    esac`
      : "";

  const inlineCheck = (indent: string): string =>
    [
      `${indent}local _lhs="\${cur%%=*}" _rhs="\${cur#*=}" _inline_hit=""`,
      `${indent}if [[ "$_lhs" == --* ]]; then`,
      `${indent}    if ${p}_flag_long "$_node" "${strFrom2("_lhs")}" && (( _fl_inline == 1 )); then`,
      `${indent}        _inline_hit="$_fl_name"`,
      `${indent}    fi`,
      `${indent}elif (( \${#_lhs} >= 2 )) && ${p}_is_short_start "$_node" "${strAt1("_lhs")}"; then`,
      `${indent}    local _llen=\${#_lhs}`,
      `${indent}    for (( _j=${j0}; _j ${cmp} _llen; _j++ )); do`,
      `${indent}        if ! ${p}_flag_short "$_node" "${strAt("_lhs", "_j")}"; then`,
      `${indent}            break`,
      `${indent}        fi`,
      `${indent}        if (( _fl_inline == 1 )); then`,
      `${indent}            if (( ${isLast("_j", "_llen")} )); then _inline_hit="$_fl_name"; fi`,
      `${indent}            break`,
      `${indent}        fi`,
      `${indent}    done`,
      `${indent}fi`,
    ].join("\n");

  const dynamicStopGuard = hasDynamicStop
    ? `\n    if [[ "$_stop" == "dynamic" ]] && (( ${arrLen("_rem")} > 0 )); then
        _use_dynamic=1
        local _has_dd=0 _rt
        for _rt in "\${_rem[@]}"; do
            if [[ "$_rt" == "--" ]]; then _has_dd=1; break; fi
        done
        if (( _has_dd == 0 )) && [[ "$cur" == -*=* ]]; then
${inlineCheck("            ")}
            if [[ -n "$_inline_hit" ]]; then
                _is_inline=1
                _inline_prefix="\${_lhs}="
                _inline_rhs="$_rhs"
            fi
        fi
    fi`
    : "";

  const ddSlice = isZsh
    ? `                if (( _i < _rlen )); then\n                    _dd_words=("\${(@)_rem[$(( _i + 1 )),-1]}")\n                fi`
    : `                _dd_words=("\${_rem[@]:_i+1}")`;

  const conflictCall =
    nodesWithConflicts.length > 0 ? `\n        ${p}_conflicts "$_node"` : "";

  const helpBlock = helpNode
    ? `\n        if (( _handled == 0 && _node == ${helpNode.id} )); then
            local _hnode=0 _w _hmiss=0
            for _w in "\${_words[@]}" "\${_dd_words[@]}"; do
                if ! ${p}_transition "$_hnode" "$_w"; then _hmiss=1; break; fi
                _hnode=$_next_node
            done
            if (( _hmiss == 0 )); then
                ${p}_subcmds "$_hnode" 0
                _emit_list=("\${_sub_items[@]}")
                ${p}_filter_items "" "$cur" 0
            fi
            directive=${ShellCompDirective.NoFileComp}
            _handled=1
        fi`
    : "";

  const disabledBlock =
    disabledNodes.length > 0
      ? `\n            case "$_node" in
                ${disabledNodes.map((n) => n.id).join("|")})
                    _emit_list=("\${_sub_items[@]}")
                    ${p}_filter_items "" "$cur" 0
                    directive=${ShellCompDirective.NoFileComp}
                    _handled=1
                    ;;
            esac`
      : "";

  return [
    `    local _node=0 _next_node="" _fl_name="" _fl_takes=0 _fl_inline=0
    local _matched_set=" " _plen=${arrLen("prior")} _i=${i0} _tok _tlen _rest _has_eq _fname _j _ch
    while (( _i ${cmp} _plen )); do
        _tok="${arrAt("prior", "_i")}"
        _tlen=\${#_tok}
        if [[ "$_tok" == "--" ]]; then
            break
        elif (( _tlen > 2 )) && [[ "$_tok" == --* ]]; then
            _rest="${strFrom2("_tok")}"
            _has_eq=0
            _fname="$_rest"
            if [[ "$_rest" == *=* ]]; then
                _has_eq=1
                _fname="\${_rest%%=*}"
            fi
            ${p}_flag_long "$_node" "$_fname" || break
            (( _i++ ))
            if (( _has_eq == 0 && _fl_takes == 1 && _i ${cmp} _plen )) && ${p}_can_consume "$_node" "${arrAt("prior", "_i")}"; then
                (( _i++ ))
            fi
            continue
        elif (( _tlen >= 2 )) && [[ "$_tok" == -* ]] && ${p}_is_short_start "$_node" "${strAt1("_tok")}"; then
            local _takes_next=0 _bad_short=0
            for (( _j=${j0}; _j ${cmp} _tlen; _j++ )); do
                _ch="${strAt("_tok", "_j")}"
                if ! ${p}_flag_short "$_node" "$_ch"; then
                    _bad_short=1; break
                fi
                if (( _fl_inline == 1 )); then
                    if (( ${isLast("_j", "_tlen")} && _fl_takes == 1 )); then _takes_next=1; fi
                    break
                fi
            done
            (( _bad_short == 1 )) && break
            (( _i++ ))
            if (( _takes_next == 1 && _i ${cmp} _plen )) && ${p}_can_consume "$_node" "${arrAt("prior", "_i")}"; then
                (( _i++ ))
            fi
            continue
        fi
        if ${p}_transition "$_node" "$_tok"; then
            _node=$_next_node
            _matched_set+="$_i "
            (( _i++ ))
            continue
        fi
        break
    done

    local -a _rem=()
    if [[ "$_matched_set" == " " ]]; then
        _rem=(${arrCopy("prior")})
    else
        for (( _i=${i0}; _i ${cmp} _plen; _i++ )); do
            if [[ "$_matched_set" != *" $_i "* ]]; then
                _rem+=("${arrAt("prior", "_i")}")
            fi
        done
    fi

    local _stop=none${stopCase}
    local _use_dynamic=0 _is_inline=0 _inline_prefix="" _inline_rhs=""
    directive=${ShellCompDirective.NoFileComp}
    local -a _result_items=() _emit_list=() _val_items=() _sub_items=() _out_items=()
    local _val_kind=none _val_delim="" _val_dir=${ShellCompDirective.NoFileComp}${dynamicStopGuard}
    if (( _use_dynamic == 0 )); then
        local _used=" " _conf=" " _after_dd=0 _stopped=0 _pending=""
        local -a _words=() _dd_words=()
        local _rlen=${arrLen("_rem")}
        _i=${i0}
        while (( _i ${cmp} _rlen )); do
            _tok="${arrAt("_rem", "_i")}"
            _tlen=\${#_tok}
            if [[ "$_tok" == "--" ]]; then
                _after_dd=1
${ddSlice}
                break
            elif (( _tlen > 2 )) && [[ "$_tok" == --* ]]; then
                _rest="${strFrom2("_tok")}"
                _has_eq=0
                _fname="$_rest"
                if [[ "$_rest" == *=* ]]; then
                    _has_eq=1
                    _fname="\${_rest%%=*}"
                fi
                if ! ${p}_flag_long "$_node" "$_fname"; then
                    if [[ "$_stop" == "unknown-flag" ]]; then
                        _stopped=1
                        _words+=(${arrRest("_rem")})
                        break
                    fi
                    (( _i++ ))
                    continue
                fi
                if (( _fl_inline == 1 )); then
                    if (( _has_eq == 1 || _fl_takes == 0 )); then
                        _used+="f:$_fl_name "
                    elif (( ${hasMore("_i", "_rlen")} )) && ${p}_can_consume "$_node" "${arrNext("_rem")}"; then
                        _used+="f:$_fl_name "
                        (( _i++ ))
                    elif (( ${isLast("_i", "_rlen")} )); then
                        _pending="$_fl_name"
                    fi
                else
                    _used+="f:$_fl_name "
                fi
                (( _i++ ))
                continue
            elif (( _tlen >= 2 )) && [[ "$_tok" == -* ]] && ${p}_is_short_start "$_node" "${strAt1("_tok")}"; then
                if [[ "$_stop" == "unknown-flag" ]]; then
                    local _all_known=1
                    for (( _j=${j0}; _j ${cmp} _tlen; _j++ )); do
                        _ch="${strAt("_tok", "_j")}"
                        if ! ${p}_flag_short "$_node" "$_ch"; then _all_known=0; break; fi
                        if (( _fl_inline == 1 )); then break; fi
                    done
                    if (( _all_known == 0 )); then
                        _stopped=1
                        _words+=(${arrRest("_rem")})
                        break
                    fi
                fi
                for (( _j=${j0}; _j ${cmp} _tlen; _j++ )); do
                    _ch="${strAt("_tok", "_j")}"
                    ${p}_flag_short "$_node" "$_ch" || continue
                    if (( _fl_inline == 0 )); then
                        _used+="f:$_fl_name "
                    else
                        if (( ${hasMore("_j", "_tlen")} || _fl_takes == 0 )); then
                            _used+="f:$_fl_name "
                        elif (( ${hasMore("_i", "_rlen")} )) && ${p}_can_consume "$_node" "${arrNext("_rem")}"; then
                            _used+="f:$_fl_name "
                            (( _i++ ))
                        elif (( ${isLast("_i", "_rlen")} )); then
                            _pending="$_fl_name"
                        fi
                        break
                    fi
                done
                (( _i++ ))
                continue
            fi
            if [[ "$_stop" == "first-positional" ]]; then
                _stopped=1
                _words+=(${arrRest("_rem")})
                break
            fi
            _words+=("$_tok")
            (( _i++ ))
        done

        local _main_cnt=${arrLen("_words")} _dd_cnt=${arrLen("_dd_words")}${conflictCall}
        local _handled=0
        if [[ -n "$_pending" ]]; then
            ${p}_flag_val "$_node" "$_pending"
            ${p}_apply_flag_val "$cur"
            _handled=1
        fi
        if (( _handled == 0 && _after_dd == 0 && _stopped == 0 )); then
            if [[ "$cur" == -*=* ]]; then
${inlineCheck("                ")}
                if [[ -n "$_inline_hit" ]]; then
                    _is_inline=1
                    _inline_prefix="\${_lhs}="
                    _inline_rhs="$_rhs"
                    ${p}_flag_val "$_node" "$_inline_hit"
                    ${p}_apply_flag_val "$_rhs"
                    _handled=1
                fi
            fi
            if (( _handled == 0 )) && [[ "$cur" == -* ]]; then
                ${p}_emit_flags "$_node" "$cur"
                _emit_list=("\${_out_items[@]}")
                ${p}_filter_items "" "$cur" 0
                directive=${ShellCompDirective.NoFileComp}
                _handled=1
            fi
        fi${helpBlock}
        if (( _handled == 0 )); then
            if (( _after_dd == 0 && _main_cnt == 0 )); then
                local _inc_alias=0
                [[ -n "$cur" ]] && _inc_alias=1
                ${p}_subcmds "$_node" "$_inc_alias"
            fi${disabledBlock}
            if (( _handled == 0 )); then
                ${p}_pos_val "$_node"
                if [[ "$_val_kind" == "dynamic" ]]; then
                    _use_dynamic=1
                elif [[ "$_val_kind" == "none" ]]; then
                    _emit_list=("\${_sub_items[@]}")
                    ${p}_filter_items "" "$cur" 0
                    directive=${ShellCompDirective.NoFileComp}
                else
                    directive=$_val_dir
                    if (( (directive & (${ShellCompDirective.FilterFileExt} | ${ShellCompDirective.FilterDirs})) != 0 )); then
                        _emit_list=("\${_val_items[@]}")
                        ${p}_filter_items "" "$cur" 1
                    else
                        _emit_list=("\${_sub_items[@]}" "\${_val_items[@]}")
                        ${p}_filter_items "" "$cur" 0
                    fi
                fi
            fi
        fi
    fi`,
  ];
}

export function emitPosixHelpers(
  spec: StaticCompletionSpec,
  keepDescriptions: boolean,
): string[] {
  const { fn, nodes } = spec;
  const p = `__${fn}`;
  const lines: string[] = [];

  lines.push(`${p}_transition() {\n    _next_node=""\n    case "$1:$2" in`);
  for (const node of nodes) {
    for (const tr of node.transitions) {
      lines.push(
        `        ${shQuote(`${node.id}:${tr.token}`)}) _next_node=${tr.targetId}; return 0 ;;`,
      );
    }
  }
  lines.push("    esac\n    return 1\n}\n");

  lines.push(`${p}_flag_long() {\n    case "$1:$2" in`);
  for (const node of nodes) {
    for (const flag of node.flags) {
      const patterns = flag.longParseNames
        .map((n) => shQuote(`${node.id}:${n}`))
        .join("|");
      lines.push(
        `        ${patterns}) _fl_name=${shQuote(flag.name)}; _fl_takes=${flag.takesValue ? 1 : 0}; _fl_inline=${flag.acceptsInlineValue ? 1 : 0}; return 0 ;;`,
      );
    }
  }
  lines.push("    esac\n    return 1\n}\n");

  lines.push(`${p}_flag_short() {\n    case "$1:$2" in`);
  for (const node of nodes) {
    for (const flag of node.flags) {
      if (!flag.short) {
        continue;
      }
      lines.push(
        `        ${shQuote(`${node.id}:${flag.short}`)}) _fl_name=${shQuote(flag.name)}; _fl_takes=${flag.takesValue ? 1 : 0}; _fl_inline=${flag.acceptsInlineValue ? 1 : 0}; return 0 ;;`,
      );
    }
  }
  lines.push("    esac\n    return 1\n}\n");

  lines.push(
    `${p}_flag_val() {\n    _val_kind=none\n    _val_delim=""\n    _val_dir=${ShellCompDirective.NoFileComp}\n    _val_items=()\n    case "$1:$2" in`,
  );
  for (const node of nodes) {
    for (const flag of node.flags) {
      if (flag.value.kind === "none") {
        continue;
      }
      lines.push(`        ${shQuote(`${node.id}:${flag.name}`)})`);
      if (flag.delimiter) {
        lines.push(`            _val_delim=${shQuote(flag.delimiter)}`);
      }
      lines.push(
        ...emitValueBody(flag.value, "            "),
        "            ;;",
      );
    }
  }
  lines.push("    esac\n}\n");

  lines.push(`${p}_subcmds() {\n    _sub_items=()\n    case "$1" in`);
  for (const node of nodes) {
    if (
      node.visibleSubcommands.length === 0 &&
      node.visibleAliases.length === 0
    ) {
      continue;
    }
    lines.push(`        ${node.id})`);
    if (node.visibleSubcommands.length > 0) {
      lines.push(
        `            _sub_items=(${node.visibleSubcommands.map(candidateExpr).join(" ")})`,
      );
    }
    if (node.visibleAliases.length > 0) {
      lines.push(
        `            if [[ "$2" == "1" ]]; then\n                _sub_items+=(${node.visibleAliases.map(candidateExpr).join(" ")})\n            fi`,
      );
    }
    lines.push("            ;;");
  }
  lines.push("    esac\n}\n");

  lines.push(`${p}_emit_flags() {
    local _nid="$1" _cur="$2" _is_dd=0 _is_short_only=0 _show_neg=0
    if [[ "$_cur" == --* ]]; then
        _is_dd=1
    elif (( \${#_cur} > 1 )); then
        _is_short_only=1
    fi
    if [[ "$_cur" == --no* ]]; then
        _show_neg=1
    fi
    _out_items=()
    case "$_nid" in`);
  for (const node of nodes) {
    const completable = node.flags.filter((f) => f.completable);
    if (completable.length === 0) {
      continue;
    }
    lines.push(`        ${node.id})`);
    for (const flag of completable) {
      const pat = `f:${flag.name}`;
      const conds = [
        ...(flag.repeatable ? [] : [`[[ "$_used" != *" ${pat} "* ]]`]),
        `[[ "$_conf" != *" ${pat} "* ]]`,
      ];
      const { longItems, lazyNeg, shortItem } = collectFlagCandidates(flag);
      lines.push(`            if ${conds.join(" && ")}; then`);
      lines.push("                if (( _is_short_only == 0 )); then");
      lines.push(
        `                    _out_items+=(${longItems.map(candidateExpr).join(" ")})`,
      );
      if (lazyNeg) {
        lines.push(
          `                    if (( _show_neg == 1 )); then\n                        _out_items+=(${candidateExpr(lazyNeg)})\n                    fi`,
        );
      }
      lines.push("                fi");
      if (shortItem) {
        lines.push(
          `                if (( _is_dd == 0 )); then\n                    _out_items+=(${candidateExpr(shortItem)})\n                fi`,
        );
      }
      lines.push("            fi");
    }
    lines.push("            ;;");
  }
  lines.push("    esac\n}\n");

  const nodesWithConflicts = nodes.filter((n) => n.conflictGroups.length > 0);
  if (nodesWithConflicts.length > 0) {
    lines.push(`${p}_conflicts() {
    local _all_used="$_used" _k
    for (( _k=0; _k<_main_cnt; _k++ )); do _all_used+="m:$_k "; done
    for (( _k=0; _k<_dd_cnt; _k++ )); do _all_used+="d:$_k "; done
    case "$1" in`);
    for (const node of nodesWithConflicts) {
      lines.push(`        ${node.id})`);
      for (const group of node.conflictGroups) {
        lines.push(`            local _hit=0 _m
            for _m in ${group.map(shQuote).join(" ")}; do
                if [[ "$_all_used" == *" $_m "* ]]; then _hit=1; break; fi
            done
            if (( _hit == 1 )); then
                for _m in ${group.map(shQuote).join(" ")}; do
                    if [[ "$_all_used" != *" $_m "* ]]; then _conf+="$_m "; fi
                done
            fi`);
      }
      lines.push("            ;;");
    }
    lines.push("    esac\n}\n");
  }

  lines.push(
    `${p}_pos_val() {\n    _val_kind=none\n    _val_dir=${ShellCompDirective.NoFileComp}\n    _val_items=()\n    case "$1" in`,
  );
  for (const node of nodes) {
    if (!hasPositionalValues(node)) {
      continue;
    }
    lines.push(`        ${node.id})`);
    function emitSlice(
      slice: StaticNodeSpec["mainArgs"],
      prefix: "m" | "d",
      idxExpr: string,
      indent: string,
    ): string[] {
      if (slice.length === 0) {
        return emitValueBody(node.overflowValue, indent);
      }
      const last = slice.at(-1)!;
      const out: string[] = [`${indent}local _aidx=$(( ${idxExpr} ))`];
      if (last.isVariadic) {
        out.push(
          `${indent}if (( _aidx >= ${slice.length} )); then _aidx=${slice.length - 1}; fi`,
        );
      }
      out.push(
        `${indent}if [[ "$_conf" == *" ${prefix}:$_aidx "* ]]; then return; fi`,
        `${indent}case "$_aidx" in`,
      );
      for (const [idx, arg] of slice.entries()) {
        out.push(
          `${indent}    ${idx})`,
          ...emitValueBody(arg.value, `${indent}        `),
          `${indent}        ;;`,
        );
      }
      if (!last.isVariadic && node.overflowValue.kind !== "none") {
        out.push(
          `${indent}    *)`,
          ...emitValueBody(node.overflowValue, `${indent}        `),
          `${indent}        ;;`,
        );
      }
      out.push(`${indent}esac`);

      return out;
    }

    lines.push("            if (( _after_dd == 1 )); then");
    if (node.ddArgs.length > 0) {
      lines.push(...emitSlice(node.ddArgs, "d", "_dd_cnt", "                "));
    } else if (node.hasDoubleDashToken) {
      lines.push(...emitValueBody(node.overflowValue, "                "));
    } else {
      lines.push(
        ...emitSlice(
          node.mainArgs,
          "m",
          "_main_cnt + _dd_cnt",
          "                ",
        ),
      );
    }
    lines.push(
      "            else",
      ...emitSlice(node.mainArgs, "m", "_main_cnt", "                "),
      "            fi",
      "            ;;",
    );
  }
  lines.push("    esac\n}\n");

  const digitNodes = nodes.filter((n) => n.hasDigitShort);
  function emitRegexHelper(
    name: string,
    defaultRe: string,
    nodeRe: (node: StaticNodeSpec) => string,
    negate: boolean,
  ): string {
    const matchExpr = negate ? '[[ ! "$2" =~ $_re ]]' : '[[ "$2" =~ $_re ]]';
    if (digitNodes.length === 0) {
      return `${name}() {\n    local _re='${defaultRe}'\n    ${matchExpr}\n}\n`;
    }
    const cases = digitNodes
      .map((node) => `        ${node.id}) _re=${shQuote(nodeRe(node))} ;;`)
      .join("\n");

    return `${name}() {\n    local _re='${defaultRe}'\n    case "$1" in\n${cases}\n    esac\n    ${matchExpr}\n}\n`;
  }

  lines.push(
    emitRegexHelper(
      `${p}_can_consume`,
      "^(--|-[A-Za-z])",
      shortStartPattern,
      true,
    ),
    emitRegexHelper(
      `${p}_is_short_start`,
      "^[A-Za-z]",
      shortStartCharPattern,
      false,
    ),
  );

  const outElem = keepDescriptions
    ? "\${_prefix}\${_item}"
    : "\${_prefix}\${_val}";
  lines.push(`${p}_filter_items() {
    local _prefix="$1" _cur="$2" _skip="$3" _tab=$'\\t' _seen=$'\\n' _item _val
    _result_items=()
    for _item in "\${_emit_list[@]}"; do
        _val="\${_item%%$_tab*}"
        if (( _skip == 0 )); then
            [[ "$_val" == "$_cur"* ]] || continue
            [[ "$_seen" == *$'\\n'"$_val"$'\\n'* ]] && continue
            _seen+="$_val"$'\\n'
        fi
        _result_items+=("${outElem}")
    done
}

${p}_apply_flag_val() {
    local _vcur="$1"
    if [[ "$_val_kind" == "dynamic" ]]; then
        _use_dynamic=1
        return
    fi
    if [[ "$_val_kind" == "none" ]]; then
        directive=${ShellCompDirective.NoFileComp}
        _result_items=()
        return
    fi
    directive=$_val_dir
    if (( (directive & (${ShellCompDirective.FilterFileExt} | ${ShellCompDirective.FilterDirs})) != 0 )); then
        _emit_list=("\${_val_items[@]}")
        ${p}_filter_items "" "$_vcur" 1
        return
    fi
    if [[ -n "$_val_delim" && "$_vcur" == *"$_val_delim"* ]]; then
        local _icur="\${_vcur##*"$_val_delim"}"
        local _before="\${_vcur%"$_val_delim$_icur"}"
        local _head="\${_before}\${_val_delim}"
        local _picked="\${_val_delim}\${_before}\${_val_delim}"
        local _tab=$'\\t' _item _v
        _emit_list=()
        for _item in "\${_val_items[@]}"; do
            _v="\${_item%%$_tab*}"
            [[ "$_picked" == *"$_val_delim$_v$_val_delim"* ]] && continue
            _emit_list+=("$_item")
        done
        ${p}_filter_items "$_head" "$_icur" 0
    else
        _emit_list=("\${_val_items[@]}")
        ${p}_filter_items "" "$_vcur" 0
    fi
}
`);

  return lines;
}
