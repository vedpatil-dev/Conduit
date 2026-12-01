package com.conduit.pipeline;

import com.conduit.storage.SqliteStorageService;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.stereotype.Service;

import java.nio.file.Path;
import java.nio.file.Paths;
import java.time.Instant;
import java.util.ArrayList;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Locale;
import java.util.Optional;
import java.util.Set;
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
    private static final Pattern SAFE_DOCKER_IMAGE_PATTERN = Pattern.compile("^[A-Za-z0-9][A-Za-z0-9._/:@-]{0,254}$");
    private static final Pattern SAFE_DOCKER_REGISTRY_PATTERN = Pattern.compile("^[A-Za-z0-9][A-Za-z0-9._:/-]{0,254}$");
    private static final Pattern SAFE_DOCKER_PLATFORM_PATTERN = Pattern.compile("^[a-z0-9]+/[a-z0-9_.-]+(/[a-z0-9_.-]+)?$");
    private static final Pattern SAFE_AGENT_LABEL_PATTERN = Pattern.compile("^[A-Za-z0-9._:/-]{1,64}$");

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
        validateDockerInputs(input.getDockerImage(), input.getDockerRegistry(), input.getDockerPlatform());
        validateStageDockerConfigs(input.getStages());
        List<String> normalizedLabels = normalizeAgentLabels(input.getAgentLabels());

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
            // Persist normalized Git credential, multi-arch Docker runtime config, and optional remote agent routing fields.
            // Prevents empty form inputs from leaving blank identifiers on newly created pipelines.
            pipeline.setGitCredentialId(normalizeOptional(input.getGitCredentialId()));
            pipeline.setDockerImage(normalizeOptional(input.getDockerImage()));
            pipeline.setDockerRegistry(normalizeOptional(input.getDockerRegistry()));
            pipeline.setDockerCredentialId(normalizeOptional(input.getDockerCredentialId()));
            pipeline.setDockerPlatform(normalizeOptional(input.getDockerPlatform()));
            pipeline.setExecutionMode(input.getExecutionMode() != null ? input.getExecutionMode() : Pipeline.ExecutionMode.LOCAL);
            pipeline.setAgentId(normalizeOptional(input.getAgentId()));
            pipeline.setAgentLabels(normalizedLabels);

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
                    stage.setDockerImage(normalizeOptional(stage.getDockerImage()));
                    stage.setDockerPlatform(normalizeOptional(stage.getDockerPlatform()));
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
        validateDockerInputs(input.getDockerImage(), input.getDockerRegistry(), input.getDockerPlatform());
        validateStageDockerConfigs(input.getStages());
        List<String> normalizedLabels = input.getAgentLabels() != null ? normalizeAgentLabels(input.getAgentLabels()) : null;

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
            // Update Git/Docker and remote agent fields when supplied while allowing explicit empty values to clear them.
            // Keeps partial updates such as status toggles from erasing existing Git, Docker, or agent routing settings.
            if (input.getGitCredentialId() != null) pipeline.setGitCredentialId(normalizeOptional(input.getGitCredentialId()));
            if (input.getDockerImage() != null) pipeline.setDockerImage(normalizeOptional(input.getDockerImage()));
            if (input.getDockerRegistry() != null) pipeline.setDockerRegistry(normalizeOptional(input.getDockerRegistry()));
            if (input.getDockerCredentialId() != null) pipeline.setDockerCredentialId(normalizeOptional(input.getDockerCredentialId()));
            if (input.getDockerPlatform() != null) pipeline.setDockerPlatform(normalizeOptional(input.getDockerPlatform()));
            if (input.getExecutionMode() != null) pipeline.setExecutionMode(input.getExecutionMode());
            if (input.getAgentId() != null) pipeline.setAgentId(normalizeOptional(input.getAgentId()));
            if (normalizedLabels != null) pipeline.setAgentLabels(normalizedLabels);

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
                    stage.setDockerImage(normalizeOptional(stage.getDockerImage()));
                    stage.setDockerPlatform(normalizeOptional(stage.getDockerPlatform()));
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

    /**
     * Validate optional Docker container image reference and registry host against flag injection and whitespace.
     */
    public static void validateDockerInputs(String dockerImage, String dockerRegistry) {
        validateDockerInputs(dockerImage, dockerRegistry, null);
    }

    /**
     * Validate optional Docker container image, registry host, and target platform against CLI flag injection.
     */
    public static void validateDockerInputs(String dockerImage, String dockerRegistry, String dockerPlatform) {
        // Reject leading dashes, whitespace, control characters, and traversal sequences in Docker image, registry, and platform values.
        // Protects ProcessBuilder docker run and docker login calls from CLI flag injection.
        if (dockerImage != null && !dockerImage.isBlank()) {
            String trimmed = dockerImage.trim();
            if (trimmed.startsWith("-") || trimmed.contains("..") || containsControlOrWhitespace(trimmed)
                    || !SAFE_DOCKER_IMAGE_PATTERN.matcher(trimmed).matches()) {
                throw new PipelineException("Invalid Docker image name");
            }
        }

        if (dockerRegistry != null && !dockerRegistry.isBlank()) {
            String trimmed = dockerRegistry.trim();
            if (trimmed.startsWith("-") || trimmed.contains("..") || containsControlOrWhitespace(trimmed)
                    || !SAFE_DOCKER_REGISTRY_PATTERN.matcher(trimmed).matches()) {
                throw new PipelineException("Invalid Docker registry host");
            }
        }

        if (dockerPlatform != null && !dockerPlatform.isBlank()) {
            String trimmed = dockerPlatform.trim();
            if (trimmed.startsWith("-") || trimmed.contains("..") || containsControlOrWhitespace(trimmed)
                    || !SAFE_DOCKER_PLATFORM_PATTERN.matcher(trimmed).matches()) {
                throw new PipelineException("Invalid Docker platform (e.g. linux/amd64, linux/arm64)");
            }
        }
    }

    /**
     * Validate optional per-stage Docker image and platform overrides before saving or triggering.
     */
    public static void validateStageDockerConfigs(List<Stage> stages) {
        // Check each stage's optional Docker overrides with the same validation rules used for pipeline-level Docker config.
        // Prevents unsafe stage-level image or --platform strings from reaching ProcessBuilder or remote agents.
        if (stages == null) {
            return;
        }
        for (Stage stage : stages) {
            if (stage != null) {
                validateDockerInputs(stage.getDockerImage(), null, stage.getDockerPlatform());
            }
        }
    }

    /**
     * Normalize, validate, and deduplicate agent routing labels.
     */
    public static List<String> normalizeAgentLabels(List<String> labels) {
        // Lowercase, deduplicate, and validate each label token so pipeline routing and agent capabilities match cleanly.
        // Rejects whitespace or punctuation outside safe identifier characters.
        if (labels == null) {
            return new ArrayList<>();
        }
        Set<String> normalized = new LinkedHashSet<>();
        for (String raw : labels) {
            if (raw == null || raw.isBlank()) {
                continue;
            }
            String trimmed = raw.trim().toLowerCase(Locale.ROOT);
            if (!SAFE_AGENT_LABEL_PATTERN.matcher(trimmed).matches()) {
                throw new PipelineException("Invalid agent label: " + trimmed);
            }
            normalized.add(trimmed);
        }
        return new ArrayList<>(normalized);
    }

    private static String normalizeOptional(String value) {
        if (value == null || value.isBlank()) {
            return null;
        }
        return value.trim();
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
