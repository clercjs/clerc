import { ShellCompDirective } from "../directives";
import type { StaticCompletionSpec } from "../spec";
import { emitBashZshCore, emitBashZshHelpers } from "./bash-zsh";
import { sanitizeComment, shQuote } from "./utils";

export function renderZshScript(spec: StaticCompletionSpec): string {
  const { name, bin, fn, hasDynamic } = spec;
  const p = `__${fn}`;
  const entryFn = `_${fn}`;
  const commentName = sanitizeComment(name);

  const dynamicBlock = hasDynamic
    ? `
    if (( _use_dynamic == 1 )); then
        local out
        out=$(${shQuote(bin)} complete -- "\${args_to_quote[@]}" 2>/dev/null)
        local -a _dyn_lines
        _dyn_lines=("\${(@f)out}")
        local lastLine="\${_dyn_lines[-1]}"
        directive=0
        if [[ "\${lastLine[1]}" == ":" ]]; then
            local _cand_dir="\${lastLine[2,-1]}"
            case "$_cand_dir" in
                ''|*[!0-9]*)
                    _result_items=("\${(@)_dyn_lines}")
                    ;;
                *)
                    directive="$_cand_dir"
                    if (( \${#_dyn_lines} > 1 )); then
                        _result_items=("\${(@)_dyn_lines[1,-2]}")
                    else
                        _result_items=()
                    fi
                    ;;
            esac
        else
            _result_items=("\${(@)_dyn_lines}")
        fi
    fi
`
    : "";

  return `#compdef ${commentName}
compdef ${entryFn} ${shQuote(name)}

# zsh completion for ${commentName} -*- shell-script -*-

${emitBashZshHelpers(spec, true)}

${emitBashZshCore(spec, "zsh")}

${entryFn}() {
    setopt local_options NO_KSH_ARRAYS
    local shellCompDirectiveError=${ShellCompDirective.Error}
    local shellCompDirectiveNoSpace=${ShellCompDirective.NoSpace}
    local shellCompDirectiveNoFileComp=${ShellCompDirective.NoFileComp}
    local shellCompDirectiveFilterFileExt=${ShellCompDirective.FilterFileExt}
    local shellCompDirectiveFilterDirs=${ShellCompDirective.FilterDirs}
    local shellCompDirectiveKeepOrder=${ShellCompDirective.KeepOrder}

    local directive comp
    local -a completions=() flagPrefix=() noSpace=() keepOrder=()

    local _orig_wcount=\${#words}
    words=("\${(@)words[1,CURRENT]}")

    local -a args_to_quote=("\${(@)words[2,-1]}")
    if (( CURRENT > _orig_wcount || \${#args_to_quote} == 0 )); then
        args_to_quote+=("")
    fi

    local -a prior=()
    local cur=""
    if (( \${#args_to_quote} > 1 )); then
        prior=("\${(@)args_to_quote[1,-2]}")
    fi
    if (( \${#args_to_quote} >= 1 )); then
        cur="\${args_to_quote[-1]}"
    fi

    local _use_dynamic=0 _is_inline=0 _inline_prefix="" _inline_rhs=""
    local -a _result_items=()
    ${p}_core${dynamicBlock}
    if (( (directive & shellCompDirectiveError) != 0 )); then
        return
    fi

    if (( _is_inline == 1 )); then
        flagPrefix=(-P "$_inline_prefix")
    fi

    if (( (directive & shellCompDirectiveNoSpace) != 0 )); then
        noSpace=(-S '')
    fi
    if (( (directive & shellCompDirectiveKeepOrder) != 0 )); then
        keepOrder=(-V)
    fi

    if (( (directive & shellCompDirectiveFilterFileExt) != 0 )); then
        local -a _exts=()
        local filter
        for filter in "\${_result_items[@]}"; do
            filter="\${filter#.}"
            filter="\${filter#\\*.}"
            [[ -n "$filter" ]] && _exts+=("$filter")
        done
        if (( \${#_exts} == 1 )); then
            _files -g "*.\${_exts[1]}" "\${flagPrefix[@]}"
        elif (( \${#_exts} > 1 )); then
            local _ext_glob="*.(\${(j:|:)_exts})"
            _files -g "$_ext_glob" "\${flagPrefix[@]}"
        else
            _files "\${flagPrefix[@]}"
        fi
    elif (( (directive & shellCompDirectiveFilterDirs) != 0 )); then
        local subdir="\${_result_items[1]}"
        if [[ -n "$subdir" ]]; then
            _files -/ -W "$subdir" "\${flagPrefix[@]}"
        else
            _files -/ "\${flagPrefix[@]}"
        fi
    else
        local _tab=$'\\t'
        for comp in "\${_result_items[@]}"; do
            if [[ -n "$comp" ]]; then
                comp=\${comp//:/\\\\:}
                comp=\${comp//$_tab/:}
                completions+=("$comp")
            fi
        done
        if _describe "\${keepOrder[@]}" "completions" completions -Q "\${flagPrefix[@]}" "\${noSpace[@]}"; then
            return 0
        elif (( (directive & shellCompDirectiveNoFileComp) != 0 )); then
            return 0
        else
            _files "\${flagPrefix[@]}"
        fi
    fi
}

if [[ "\${funcstack[1]}" == "${entryFn}" ]]; then
    ${entryFn}
fi`;
}
