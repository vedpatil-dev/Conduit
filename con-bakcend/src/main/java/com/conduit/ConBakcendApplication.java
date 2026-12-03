package com.conduit;

import org.springframework.boot.SpringApplication;
import org.springframework.boot.autoconfigure.SpringBootApplication;
import org.springframework.boot.context.properties.EnableConfigurationProperties;
import org.springframework.scheduling.annotation.EnableAsync;
import org.springframework.scheduling.annotation.EnableScheduling;
import com.conduit.config.ConduitProperties;

@SpringBootApplication
@EnableConfigurationProperties(ConduitProperties.class)
@EnableAsync
// Enable periodic background scheduling for maintenance jobs such as reclaiming timed-out agent runs.
// Keeps stale disconnected build agents from leaving runs stuck in RUNNING indefinitely.
@EnableScheduling
public class ConBakcendApplication {

    public static void main(String[] args) {
        SpringApplication.run(ConBakcendApplication.class, args);
    }

}
