package com.conduit.security;

import com.conduit.auth.AuthService;
import com.conduit.auth.JwtService;
import com.conduit.auth.Role;
import com.conduit.auth.User;
import com.conduit.pipeline.BuildStep;
import com.conduit.pipeline.DefinitionType;
import com.conduit.pipeline.Pipeline;
import com.conduit.pipeline.PipelineService;
import com.conduit.storage.SqliteStorageService;
import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.io.TempDir;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.autoconfigure.web.servlet.AutoConfigureMockMvc;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.http.MediaType;
import org.springframework.test.context.ActiveProfiles;
import org.springframework.test.context.DynamicPropertyRegistry;
import org.springframework.test.context.DynamicPropertySource;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.MvcResult;

import java.nio.file.Path;
import java.util.List;

import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.*;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

@SpringBootTest
@AutoConfigureMockMvc
@ActiveProfiles("local")
class SecurityRbacTest {

    @TempDir
    static Path tempDir;

    @DynamicPropertySource
    static void configureTempDataDir(DynamicPropertyRegistry registry) {
        registry.add("conduit.data-dir", () -> tempDir.toAbsolutePath().toString());
    }

    @Autowired
    private MockMvc mockMvc;

    @Autowired
    private AuthService authService;

    @Autowired
    private JwtService jwtService;

    @Autowired
    private PipelineService pipelineService;

    @Autowired
    private SqliteStorageService storageService;

    @Autowired
    private ObjectMapper objectMapper;

    private User viewer;
    private User developer;
    private User admin;
    private Pipeline pipeline;

    @BeforeEach
    void setUp() {
        storageService.delete("users");
        storageService.delete("pipelines");
        storageService.delete("runs");

        admin = authService.createUser("rbac-admin", "a@test.local", "Strong@123", Role.ADMIN);
        developer = authService.createUser("rbac-dev", "d@test.local", "Strong@123", Role.DEVELOPER);
        viewer = authService.createUser("rbac-viewer", "v@test.local", "Strong@123", Role.VIEWER);

        Pipeline input = new Pipeline();
        input.setName("rbac-pipeline");
        input.setDefinitionType(DefinitionType.FREESTYLE);
        input.setBuildSteps(List.of(new BuildStep("Echo", "echo ok")));
        pipeline = pipelineService.create(input, admin.getId());
    }

    @Test
    void unauthenticatedRequestsReturn401AndQueryParamJwtIsRejected() throws Exception {
        mockMvc.perform(get("/api/pipelines"))
                .andExpect(status().isUnauthorized());

        String adminJwt = jwtService.generateAccessToken(admin);
        mockMvc.perform(get("/api/pipelines").queryParam("token", adminJwt))
                .andExpect(status().isUnauthorized());
    }

    @Test
    void viewerCannotTriggerOrCancelWhileDeveloperCan() throws Exception {
        String viewerJwt = jwtService.generateAccessToken(viewer);
        String devJwt = jwtService.generateAccessToken(developer);

        mockMvc.perform(post("/api/pipelines/" + pipeline.getId() + "/trigger")
                        .header("Authorization", "Bearer " + viewerJwt))
                .andExpect(status().isForbidden());

        mockMvc.perform(post("/api/runs/some-run-id/cancel")
                        .header("Authorization", "Bearer " + viewerJwt))
                .andExpect(status().isForbidden());

        MvcResult triggerResult = mockMvc.perform(post("/api/pipelines/" + pipeline.getId() + "/trigger")
                        .header("Authorization", "Bearer " + devJwt))
                .andExpect(status().isOk())
                .andReturn();

        JsonNode runJson = objectMapper.readTree(triggerResult.getResponse().getContentAsString());
        String runId = runJson.get("id").asText();

        // Issue a single-use SSE stream ticket and confirm it works once for runId and fails on replay or wrong runId
        MvcResult ticketResult = mockMvc.perform(post("/api/runs/" + runId + "/stream-ticket")
                        .header("Authorization", "Bearer " + viewerJwt)
                        .contentType(MediaType.APPLICATION_JSON))
                .andExpect(status().isOk())
                .andReturn();
        String ticket = objectMapper.readTree(ticketResult.getResponse().getContentAsString()).get("ticket").asText();

        mockMvc.perform(get("/api/runs/other-run/stream").queryParam("ticket", ticket))
                .andExpect(status().isUnauthorized());

        // Re-issue a valid ticket for runId, consume once, then reject replay
        MvcResult ticketResult2 = mockMvc.perform(post("/api/runs/" + runId + "/stream-ticket")
                        .header("Authorization", "Bearer " + viewerJwt))
                .andExpect(status().isOk())
                .andReturn();
        String ticket2 = objectMapper.readTree(ticketResult2.getResponse().getContentAsString()).get("ticket").asText();

        mockMvc.perform(get("/api/runs/" + runId + "/stream").queryParam("ticket", ticket2))
                .andExpect(status().isOk());

        mockMvc.perform(get("/api/runs/" + runId + "/stream").queryParam("ticket", ticket2))
                .andExpect(status().isUnauthorized());
    }

    @Test
    void accessTokenIssuedBeforePasswordChangeIsRejectedImmediately() throws Exception {
        String devJwt = jwtService.generateAccessToken(developer);

        mockMvc.perform(get("/api/users/me")
                        .header("Authorization", "Bearer " + devJwt))
                .andExpect(status().isOk());

        authService.changePassword(developer.getId(), "Strong@123", "Changed@456");

        mockMvc.perform(get("/api/users/me")
                        .header("Authorization", "Bearer " + devJwt))
                .andExpect(status().isUnauthorized());
    }
}
