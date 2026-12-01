package com.conduit.pipeline;

import com.conduit.storage.SqliteStorageService;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.stereotype.Service;

import java.nio.file.Path;
import java.nio.file.Paths;
import java.time.Instant;
import java.util.ArrayList;
import java.util.List;
import java.util.Optional;
import java.util.UUID;
import java.util.regex.Pattern;

/**
 * Pipeline CRUD business logic and input validation.
 */
@Service
public class PipelineService {

    private static final Logger log = LoggerFactory.getLogger(PipelineService.class);
    private static final String PIPELINES_PATH = "pipelines";
    private static final Pattern SAFE_BRANCH_PATTERN = Pattern.compile("^[A-Za-z0-9._/-]+$");

    private final SqliteStorageService storageService;

    public PipelineService(SqliteStorageService storageService) {
        this.storageService = storageService;
    }

    /**
     * List all pipelines.
     */
    public List<Pipeline> list() {
        return storageService.readList(PIPELINES_PATH, Pipeline.class);
    }

    /**
     * Find a pipeline by ID.
     */
    public Optional<Pipeline> findById(String id) {
        return list().stream()
                .filter(p -> p.getId().equals(id))
                .findFirst();
    }

    /**
     * Create a new pipeline.
     */
    public Pipeline create(Pipeline input, String createdBy) {
        // Validate required name and safe git/path fields before scanning the stored collection so null inputs never cause NPEs.
        // Rejects unsafe repository URLs, branch names, and traversal paths at creation time as well as execution time.
        if (input.getName() == null || input.getName().isBlank()) {
            throw new PipelineException("Pipeline name is required");
        }
        validateRepoInputs(input.getRepoUrl(), input.getBranch(), input.getConduitFilePath());

        final Pipeline[] created = new Pipeline[1];
        final PipelineException[] error = new PipelineException[1];

        storageService.updateList(PIPELINES_PATH, Pipeline.class, pipelines -> {
            boolean exists = pipelines.stream().anyMatch(p -> p.getName().equalsIgnoreCase(input.getName()));
            if (exists) {
                error[0] = new PipelineException("Pipeline '" + input.getName() + "' already exists");
                return pipelines;
            }

            Pipeline pipeline = new Pipeline(
                    input.getName(),
                    input.getDescription(),
                    input.getRepoUrl(),
                    input.getBranch(),
                    input.getDefinitionType() != null ? input.getDefinitionType() : DefinitionType.FREESTYLE,
                    input.getTrigger() != null ? input.getTrigger() : TriggerType.MANUAL,
                    createdBy
            );

            pipeline.setStatus(input.getStatus() != null ? input.getStatus() : PipelineStatus.ACTIVE);
            pipeline.setConduitFilePath(
                    input.getConduitFilePath() != null && !input.getConduitFilePath().isBlank()
                            ? input.getConduitFilePath().trim()
                            : "ConduitFile"
            );
            pipeline.setScript(input.getScript());
            pipeline.setCronExpression(input.getCronExpression());
            pipeline.setCredentialIds(input.getCredentialIds() != null ? input.getCredentialIds() : new ArrayList<>());

            if (input.getBuildSteps() != null) {
                for (int i = 0; i < input.getBuildSteps().size(); i++) {
                    BuildStep step = input.getBuildSteps().get(i);
                    if (step.getId() == null || step.getId().isBlank()) {
                        step.setId(UUID.randomUUID().toString());
                    }
                    step.setOrder(i);
                }
                pipeline.setBuildSteps(input.getBuildSteps());
            }

            if (input.getStages() != null) {
                for (int i = 0; i < input.getStages().size(); i++) {
                    Stage stage = input.getStages().get(i);
                    if (stage.getId() == null || stage.getId().isBlank()) {
                        stage.setId(UUID.randomUUID().toString());
                    }
                    stage.setOrder(i);
                }
                pipeline.setStages(input.getStages());
            }

            pipelines.add(pipeline);
            created[0] = pipeline;
            log.info("Created pipeline '{}' (id: {}, type: {})", pipeline.getName(), pipeline.getId(), pipeline.getDefinitionType());
            return pipelines;
        });

        if (error[0] != null) {
            throw error[0];
        }
        return created[0];
    }

    /**
     * Update an existing pipeline.
     */
    public Pipeline update(String id, Pipeline input) {
        validateRepoInputs(input.getRepoUrl(), input.getBranch(), input.getConduitFilePath());

        final Pipeline[] updated = new Pipeline[1];
        final PipelineException[] error = new PipelineException[1];

        storageService.updateList(PIPELINES_PATH, Pipeline.class, pipelines -> {
            Pipeline pipeline = pipelines.stream()
                    .filter(p -> p.getId().equals(id))
                    .findFirst()
                    .orElse(null);

            if (pipeline == null) {
                error[0] = new PipelineException("Pipeline not found");
                return pipelines;
            }

            if (input.getName() != null && !input.getName().isBlank()
                    && !input.getName().equalsIgnoreCase(pipeline.getName())) {
                boolean conflict = pipelines.stream()
                        .filter(p -> !p.getId().equals(id))
                        .anyMatch(p -> p.getName().equalsIgnoreCase(input.getName()));
                if (conflict) {
                    error[0] = new PipelineException("Pipeline '" + input.getName() + "' already exists");
                    return pipelines;
                }
                pipeline.setName(input.getName());
            }

            if (input.getDescription() != null) pipeline.setDescription(input.getDescription());
            if (input.getRepoUrl() != null) pipeline.setRepoUrl(input.getRepoUrl());
            if (input.getBranch() != null) pipeline.setBranch(input.getBranch());
            if (input.getDefinitionType() != null) pipeline.setDefinitionType(input.getDefinitionType());
            if (input.getConduitFilePath() != null) pipeline.setConduitFilePath(input.getConduitFilePath());
            if (input.getScript() != null) pipeline.setScript(input.getScript());
            if (input.getTrigger() != null) pipeline.setTrigger(input.getTrigger());
            if (input.getCronExpression() != null) pipeline.setCronExpression(input.getCronExpression());
            if (input.getStatus() != null) pipeline.setStatus(input.getStatus());
            if (input.getCredentialIds() != null) pipeline.setCredentialIds(input.getCredentialIds());

            if (input.getBuildSteps() != null) {
                for (int i = 0; i < input.getBuildSteps().size(); i++) {
                    BuildStep step = input.getBuildSteps().get(i);
                    if (step.getId() == null || step.getId().isBlank()) {
                        step.setId(UUID.randomUUID().toString());
                    }
                    step.setOrder(i);
                }
                pipeline.setBuildSteps(input.getBuildSteps());
            }

            if (input.getStages() != null) {
                for (int i = 0; i < input.getStages().size(); i++) {
                    Stage stage = input.getStages().get(i);
                    if (stage.getId() == null || stage.getId().isBlank()) {
                        stage.setId(UUID.randomUUID().toString());
                    }
                    stage.setOrder(i);
                }
                pipeline.setStages(input.getStages());
            }

            pipeline.setUpdatedAt(Instant.now());
            updated[0] = pipeline;
            log.info("Updated pipeline '{}' (id: {})", pipeline.getName(), id);
            return pipelines;
        });

        if (error[0] != null) {
            throw error[0];
        }
        return updated[0];
    }

    /**
     * Update only a pipeline's status without overwriting steps, stages, or bound credentials.
     */
    public void updateStatus(String id, PipelineStatus status) {
        // Mutate only status and updatedAt so Pipeline's default empty collections never wipe buildSteps, stages, or credentialIds.
        // Fixes credential and step loss whenever RunService/RunExecutor toggles RUNNING/ACTIVE state.
        storageService.updateList(PIPELINES_PATH, Pipeline.class, pipelines -> {
            pipelines.stream()
                    .filter(p -> p.getId().equals(id))
                    .findFirst()
                    .ifPresent(p -> {
                        p.setStatus(status);
                        p.setUpdatedAt(Instant.now());
                    });
            return pipelines;
        });
    }

    /**
     * Delete a pipeline by ID.
     */
    public void delete(String id) {
        final PipelineException[] error = new PipelineException[1];
        storageService.updateList(PIPELINES_PATH, Pipeline.class, pipelines -> {
            boolean removed = pipelines.removeIf(p -> p.getId().equals(id));
            if (!removed) {
                error[0] = new PipelineException("Pipeline not found");
            } else {
                log.info("Deleted pipeline (id: {})", id);
            }
            return pipelines;
        });

        if (error[0] != null) {
            throw error[0];
        }
    }

    /**
     * Validate git repository URL, branch, and ConduitFile path against injection and path traversal.
     */
    public static void validateRepoInputs(String repoUrl, String branch, String conduitFilePath) {
        // Reject shell metacharacters, leading dashes, control characters, and traversal sequences in pipeline git/path fields.
        // Protects ProcessBuilder git calls and workspace file reads from option injection and directory escape.
        if (repoUrl != null && !repoUrl.isBlank()) {
            String trimmed = repoUrl.trim();
            if (trimmed.startsWith("-") || containsControlOrWhitespace(trimmed)) {
                throw new PipelineException("Invalid repository URL");
            }
            boolean allowedScheme = trimmed.startsWith("https://")
                    || trimmed.startsWith("http://")
                    || trimmed.startsWith("ssh://")
                    || trimmed.startsWith("git@");
            if (!allowedScheme) {
                throw new PipelineException("Repository URL must start with https://, http://, ssh://, or git@");
            }
        }

        if (branch != null && !branch.isBlank()) {
            String trimmed = branch.trim();
            if (trimmed.startsWith("-") || trimmed.contains("..") || !SAFE_BRANCH_PATTERN.matcher(trimmed).matches()) {
                throw new PipelineException("Invalid branch name");
            }
        }

        if (conduitFilePath != null && !conduitFilePath.isBlank()) {
            String trimmed = conduitFilePath.trim();
            if (containsControlChars(trimmed)) {
                throw new PipelineException("Invalid ConduitFile path");
            }
            Path p = Paths.get(trimmed);
            if (p.isAbsolute() || p.normalize().startsWith("..")) {
                throw new PipelineException("ConduitFile path must stay inside the workspace");
            }
        }
    }

    private static boolean containsControlOrWhitespace(String s) {
        for (int i = 0; i < s.length(); i++) {
            char c = s.charAt(i);
            if (Character.isWhitespace(c) || Character.isISOControl(c)) {
                return true;
            }
        }
        return false;
    }

    private static boolean containsControlChars(String s) {
        for (int i = 0; i < s.length(); i++) {
            if (Character.isISOControl(s.charAt(i))) {
                return true;
            }
        }
        return false;
    }

    // --- Exception ---

    public static class PipelineException extends RuntimeException {
        public PipelineException(String message) {
            super(message);
        }
    }
}
