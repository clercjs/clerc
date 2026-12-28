import { ShellCompDirective } from "../directives";
import type { StaticCompletionSpec } from "../spec";
import { emitBashZshCore, emitBashZshHelpers } from "./bash-zsh";
import { sanitizeComment, shQuote } from "./utils";

export function renderBashScript(spec: StaticCompletionSpec): string {
  const { name, bin, fn, hasDynamic } = spec;
  const p = `__${fn}`;
  const commentName = sanitizeComment(name);

  const dynamicBlock = hasDynamic
    ? `
    if (( _use_dynamic == 1 )); then
        local out
        out=$(${shQuote(bin)} complete -- "\${req_args[@]}" 2>/dev/null)
        directive=0
        if [[ "$out" == *:* ]]; then
            local _last_line="\${out##*$'\\n'}"
            if [[ "$_last_line" == :* ]]; then
                local _cand_dir="\${_last_line#:}"
                case "$_cand_dir" in
                    ''|*[!0-9]*) ;;
                    *)
                        directive="$_cand_dir"
                        if [[ "$out" == *$'\\n'* ]]; then
                            out="\${out%$'\\n'*}"
                        else
                            out=""
                        fi
                        ;;
                esac
            fi
        fi
        local _tab=$'\\t' _line _val
        _result_items=()
        while IFS= read -r _line; do
            [[ -z "$_line" ]] && continue
            _val="\${_line%%$_tab*}"
            _result_items+=("$_val")
        done <<< "$out"
    fi
`
    : "";

  return `# bash completion for ${commentName}

${emitBashZshHelpers(spec, false)}

${emitBashZshCore(spec, "bash")}

${p}_complete() {
    local shellCompDirectiveError=${ShellCompDirective.Error}
    local shellCompDirectiveNoSpace=${ShellCompDirective.NoSpace}
    local shellCompDirectiveNoFileComp=${ShellCompDirective.NoFileComp}
    local shellCompDirectiveFilterFileExt=${ShellCompDirective.FilterFileExt}
    local shellCompDirectiveFilterDirs=${ShellCompDirective.FilterDirs}
    local shellCompDirectiveKeepOrder=${ShellCompDirective.KeepOrder}

    local cur prev words cword directive _wb_chars=""
    [[ "$COMP_WORDBREAKS" == *=* ]] && _wb_chars+="="
    [[ "$COMP_WORDBREAKS" == *:* ]] && _wb_chars+=":"

    if declare -F _get_comp_words_by_ref >/dev/null 2>&1; then
        _get_comp_words_by_ref -n "=:" cur prev words cword
    else
        words=()
        cword=0
        local _ci=0 _cn=\${#COMP_WORDS[@]} _w _join_next=0 _last _is_wb _can_join
        while (( _ci < _cn )); do
            _w="\${COMP_WORDS[_ci]}"
            _is_wb=0
            [[ -n "$_wb_chars" && \${#_w} -eq 1 && "$_wb_chars" == *"$_w"* ]] && _is_wb=1
            if (( \${#words[@]} > 0 && (_join_next == 1 || _is_wb == 1) )); then
                _last=$(( \${#words[@]} - 1 ))
                _can_join=0
                if (( _join_next == 1 )); then
                    [[ -n "$_w" ]] && _can_join=1
                elif [[ -n "\${words[_last]}" ]]; then
                    _can_join=1
                fi
                if (( _can_join == 1 )) && ! ( [[ -n "\${COMP_LINE:-}" ]] && [[ "$COMP_LINE" == *"\${words[_last]} $_w"* ]] ); then
                    words[_last]+="$_w"
                    (( _ci == COMP_CWORD )) && cword=$_last
                    _join_next=$_is_wb
                    (( _ci++ ))
                    continue
                fi
                _join_next=0
            fi
            words+=("$_w")
            (( _ci == COMP_CWORD )) && cword=$(( \${#words[@]} - 1 ))
            (( _ci++ ))
        done
        cur="\${words[cword]}"
    fi

    local -a req_args=() prior=()
    local i
    for (( i=1; i<=cword; i++ )); do
        req_args+=("\${words[i]}")
        if (( i < cword )); then
            prior+=("\${words[i]}")
        fi
    done

    local _use_dynamic=0 _is_inline=0 _inline_prefix="" _inline_rhs=""
    local -a _result_items=()
    ${p}_core${dynamicBlock}
    if (( (directive & shellCompDirectiveError) != 0 )); then
        return
    fi
    if (( (directive & shellCompDirectiveNoSpace) != 0 )); then
        compopt -o nospace 2>/dev/null
    fi
    if (( (directive & shellCompDirectiveKeepOrder) != 0 )); then
        compopt -o nosort 2>/dev/null
    fi
    if (( (directive & shellCompDirectiveNoFileComp) != 0 )); then
        compopt +o default 2>/dev/null
    fi

    local flagPrefix="" matchCur="$cur"
    if (( _is_inline == 1 )); then
        flagPrefix="$_inline_prefix"
        matchCur="$_inline_rhs"
    fi

    if (( (directive & shellCompDirectiveFilterFileExt) != 0 )); then
        local filter="" ext
        for ext in "\${_result_items[@]}"; do
            filter="\${filter:+$filter|}\${ext}"
        done
        local _had_extglob=0
        shopt -q extglob && _had_extglob=1
        shopt -s extglob
        compopt -o filenames 2>/dev/null
        local -a _files=() _dirs=()
        local _p _seen_paths=$'\\n'
        while IFS= read -r _p; do
            [[ -z "$_p" ]] && continue
            _seen_paths+="$_p"$'\\n'
            _files+=("\${flagPrefix}\${_p}")
        done < <(compgen -f -X "!*.@($filter)" -- "$matchCur")
        while IFS= read -r _p; do
            [[ -z "$_p" ]] && continue
            [[ "$_seen_paths" == *$'\\n'"$_p"$'\\n'* ]] && continue
            _dirs+=("\${flagPrefix}\${_p}")
        done < <(compgen -d -- "$matchCur")
        (( _had_extglob == 0 )) && shopt -u extglob
        COMPREPLY=("\${_dirs[@]}" "\${_files[@]}")
    elif (( (directive & shellCompDirectiveFilterDirs) != 0 )); then
        compopt -o dirnames 2>/dev/null
        local _p
        COMPREPLY=()
        while IFS= read -r _p; do
            [[ -z "$_p" ]] && continue
            COMPREPLY+=("\${flagPrefix}\${_p}")
        done < <(compgen -d -- "$matchCur")
    else
        local value
        COMPREPLY=()
        for value in "\${_result_items[@]}"; do
            if [[ "$value" == "$matchCur"* ]]; then
                COMPREPLY+=("\${flagPrefix}\${value}")
            fi
        done
    fi

    if [[ -n "$_wb_chars" && "$cur" == *[$_wb_chars]* ]]; then
        local _wb_prefix="\${cur%"\${cur##*[$_wb_chars]}"}" _ri
        for (( _ri=0; _ri<\${#COMPREPLY[@]}; _ri++ )); do
            COMPREPLY[_ri]="\${COMPREPLY[_ri]#"$_wb_prefix"}"
        done
    fi
}

complete -o default -F ${p}_complete ${shQuote(name)}`;
}
