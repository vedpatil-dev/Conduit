package com.conduit.run;

import java.util.ArrayList;
import java.util.List;
import java.util.Locale;
import java.util.regex.Matcher;
import java.util.regex.Pattern;
import java.util.regex.PatternSyntaxException;

/**
 * Safe expression evaluator for workflow Condition nodes without arbitrary script execution.
 */
public final class ConditionEvaluator {

    private static final Pattern SHELL_PREFIX_PATTERN = Pattern.compile("(?i)^shell\\s*:\\s*(.+)$", Pattern.DOTALL);
    private static final Pattern COMPARISON_PATTERN = Pattern.compile(
            "^(branch|trigger|status)\\s*(==|!=|=~)\\s*(.+)$",
            Pattern.CASE_INSENSITIVE
    );

    private ConditionEvaluator() {
    }

    public static boolean isShellCondition(String expr) {
        return extractShellCommand(expr) != null;
    }

    public static String extractShellCommand(String expr) {
        if (expr == null) return null;
        String trimmed = expr.trim();
        Matcher m = SHELL_PREFIX_PATTERN.matcher(trimmed);
        if (!m.matches()) {
            return null;
        }
        String cmd = m.group(1).trim();
        return cmd.isEmpty() ? null : cmd;
    }

    // Detect failure-handling or unconditional predicates so cleanup/alert branches run even after upstream failures.
    // Keeps regular conditional branches gated out once an upstream stage has failed.
    public static boolean handlesUpstreamFailure(String expr) {
        if (expr == null || expr.isBlank()) {
            return false;
        }
        String lower = expr.toLowerCase(Locale.ROOT);
        if (lower.matches(".*\\balways\\b.*")) {
            return true;
        }
        return lower.matches(".*\\bstatus\\s*==\\s*['\"]?(failure|failed)['\"]?.*")
                || lower.matches(".*\\bstatus\\s*!=\\s*['\"]?(success|passed)['\"]?.*");
    }

    // Evaluate boolean expressions across branch, trigger, and upstream status with quote-aware && / || precedence.
    // Returns both the boolean outcome and a concise diagnostic detail string for run logs.
    public static EvaluationResult evaluate(String expr, Context ctx) {
        if (expr == null || expr.isBlank()) {
            return new EvaluationResult(false, "empty condition");
        }
        String trimmed = expr.trim();
        List<String> orTerms = splitTopLevel(trimmed, "||");
        for (String term : orTerms) {
            List<String> andAtoms = splitTopLevel(term, "&&");
            boolean allMatched = !andAtoms.isEmpty();
            String lastDetail = "";
            for (String atom : andAtoms) {
                EvaluationResult res = evaluateAtom(atom.trim(), ctx);
                lastDetail = res.detail();
                if (!res.matched()) {
                    allMatched = false;
                    break;
                }
            }
            if (allMatched) {
                return new EvaluationResult(true, lastDetail);
            }
        }
        return new EvaluationResult(
                false,
                "branch=" + safeStr(ctx.branch()) + ", trigger=" + safeStr(ctx.trigger())
                        + ", upstreamFailed=" + ctx.upstreamFailed()
        );
    }

    private static EvaluationResult evaluateAtom(String atom, Context ctx) {
        String clean = stripOuterParens(atom);
        if (clean.equalsIgnoreCase("always") || clean.equalsIgnoreCase("true")) {
            return new EvaluationResult(true, "always");
        }
        if (clean.equalsIgnoreCase("never") || clean.equalsIgnoreCase("false")) {
            return new EvaluationResult(false, "never");
        }

        Matcher m = COMPARISON_PATTERN.matcher(clean);
        if (!m.matches()) {
            return new EvaluationResult(false, "unrecognized condition syntax: " + clean);
        }

        String field = m.group(1).toLowerCase(Locale.ROOT);
        String op = m.group(2);
        String expected = unquote(m.group(3).trim());

        return switch (field) {
            case "branch" -> compareString(op, safeStr(ctx.branch()), expected, false, "branch");
            case "trigger" -> compareString(op, safeStr(ctx.trigger()), expected, true, "trigger");
            case "status" -> evaluateStatus(op, expected, ctx.upstreamFailed());
            default -> new EvaluationResult(false, "unknown field: " + field);
        };
    }

    private static EvaluationResult evaluateStatus(String op, String expected, boolean upstreamFailed) {
        String actualStatus = upstreamFailed ? "failure" : "success";
        String normalizedExpected = expected.trim().toLowerCase(Locale.ROOT);
        if (normalizedExpected.equals("passed")) normalizedExpected = "success";
        if (normalizedExpected.equals("failed")) normalizedExpected = "failure";
        if (op.equals("=~")) {
            return compareString(op, actualStatus, normalizedExpected, true, "status");
        }
        boolean eq = actualStatus.equals(normalizedExpected);
        boolean matched = op.equals("==") ? eq : !eq;
        return new EvaluationResult(matched, "status=" + actualStatus);
    }

    private static EvaluationResult compareString(
            String op,
            String actual,
            String expected,
            boolean ignoreCase,
            String label
    ) {
        if (op.equals("=~")) {
            try {
                boolean matched = Pattern.compile(expected).matcher(actual).find();
                return new EvaluationResult(matched, label + "=" + actual);
            } catch (PatternSyntaxException e) {
                return new EvaluationResult(false, "invalid regex: " + e.getDescription());
            }
        }
        boolean eq = ignoreCase ? actual.equalsIgnoreCase(expected) : actual.equals(expected);
        boolean matched = op.equals("==") ? eq : !eq;
        return new EvaluationResult(matched, label + "=" + actual);
    }

    private static List<String> splitTopLevel(String input, String delimiter) {
        List<String> parts = new ArrayList<>();
        char quote = 0;
        boolean escaped = false;
        int depth = 0;
        int lastStart = 0;

        for (int i = 0; i < input.length(); i++) {
            char ch = input.charAt(i);
            if (escaped) {
                escaped = false;
                continue;
            }
            if (ch == '\\' && quote != 0) {
                escaped = true;
                continue;
            }
            if (quote != 0) {
                if (ch == quote) quote = 0;
                continue;
            }
            if (ch == '\'' || ch == '"') {
                quote = ch;
                continue;
            }
            if (ch == '(') {
                depth++;
            } else if (ch == ')' && depth > 0) {
                depth--;
            } else if (depth == 0 && input.startsWith(delimiter, i)) {
                parts.add(input.substring(lastStart, i));
                i += delimiter.length() - 1;
                lastStart = i + 1;
            }
        }
        parts.add(input.substring(lastStart));
        return parts;
    }

    private static String stripOuterParens(String s) {
        String trimmed = s.trim();
        while (trimmed.startsWith("(") && trimmed.endsWith(")") && trimmed.length() >= 2) {
            trimmed = trimmed.substring(1, trimmed.length() - 1).trim();
        }
        return trimmed;
    }

    private static String unquote(String s) {
        if (s.length() >= 2 && ((s.startsWith("'") && s.endsWith("'")) || (s.startsWith("\"") && s.endsWith("\"")))) {
            return s.substring(1, s.length() - 1);
        }
        return s;
    }

    private static String safeStr(String s) {
        return s != null ? s : "";
    }

    public record Context(String branch, String trigger, boolean upstreamFailed) {}

    public record EvaluationResult(boolean matched, String detail) {}
}
