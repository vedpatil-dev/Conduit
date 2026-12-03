package com.conduit.run;

import org.junit.jupiter.api.Test;

import static org.junit.jupiter.api.Assertions.*;

class ConditionEvaluatorTest {

    // Verify ConditionEvaluator across branch/trigger/status comparisons, boolean operators, regexes, and shell prefixes.
    // Guarantees safe expression evaluation without executing arbitrary scripting code.
    @Test
    void evaluatesBranchTriggerStatusCompoundAndRegexPredicates() {
        var mainManualOk = new ConditionEvaluator.Context("main", "MANUAL", false);
        assertTrue(ConditionEvaluator.evaluate("branch == 'main'", mainManualOk).matched());
        assertFalse(ConditionEvaluator.evaluate("branch != 'main'", mainManualOk).matched());
        assertTrue(ConditionEvaluator.evaluate("trigger == 'manual' && status == 'success'", mainManualOk).matched());
        assertTrue(ConditionEvaluator.evaluate("always", mainManualOk).matched());
        assertFalse(ConditionEvaluator.evaluate("status == 'failure'", mainManualOk).matched());

        var relWebhookFailed = new ConditionEvaluator.Context("release/v2.1", "WEBHOOK", true);
        assertTrue(ConditionEvaluator.evaluate("branch =~ '^release/.*' && status == 'failure'", relWebhookFailed).matched());
        assertTrue(ConditionEvaluator.evaluate("branch == 'main' || trigger == 'WEBHOOK'", relWebhookFailed).matched());
        assertTrue(ConditionEvaluator.handlesUpstreamFailure("status == 'failure'"));
        assertTrue(ConditionEvaluator.handlesUpstreamFailure("always"));
        assertFalse(ConditionEvaluator.handlesUpstreamFailure("branch == 'main'"));

        // Invalid regex must safely return false instead of throwing
        assertFalse(ConditionEvaluator.evaluate("branch =~ '[unclosed'", mainManualOk).matched());

        assertTrue(ConditionEvaluator.isShellCondition("shell: test -f Dockerfile"));
        assertEquals("test -f Dockerfile", ConditionEvaluator.extractShellCommand("shell: test -f Dockerfile"));
        assertFalse(ConditionEvaluator.isShellCondition("branch == 'main'"));
    }
}
