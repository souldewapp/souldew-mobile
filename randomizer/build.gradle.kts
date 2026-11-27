// UPR ZX 4.6.1 + the souldew bridge → JavaScript with TeaVM (runs in a Web Worker in the app).
// Run `node randomizer/prepare.mjs` first (writes build/gen), then `node randomizer/build.mjs` (runs this).
buildscript {
    // the plugin brings teavm-core onto the build's class path: the fixed one (see teavm-fix.mjs) instead
    configurations.classpath {
        resolutionStrategy.dependencySubstitution {
            substitute(module("org.teavm:teavm-core")).using(module("org.teavm:teavm-core:0.16.0-sd1"))
                .because("TeaVM 0.16.0 drops the parentheses of a * (b / c) for doubles")
        }
    }
}

plugins {
    java
    id("org.teavm") version "0.16.0"
}

repositories {
    // teavm-core 0.16.0-sd1 (randomizer/teavm-fix.mjs): the official jar with the parenthesis fix in the JS printer
    maven { url = uri("build/teavm-repo") }
    mavenCentral()
}

configurations.all {
    resolutionStrategy.dependencySubstitution {
        substitute(module("org.teavm:teavm-core")).using(module("org.teavm:teavm-core:0.16.0-sd1"))
            .because("TeaVM 0.16.0 drops the parentheses of a * (b / c) for doubles")
    }
}

layout.buildDirectory = file("build/gradle")

java {
    sourceCompatibility = JavaVersion.VERSION_17
    targetCompatibility = JavaVersion.VERSION_17
}

sourceSets {
    main {
        java {
            setSrcDirs(listOf("src", "build/gen"))
            exclude("souldew/rando/GenTables.java", "souldew/rando/JvmMain.java")
        }
    }
}

tasks.withType<JavaCompile> {
    options.encoding = "UTF-8"
    options.compilerArgs.add("-nowarn")
}

dependencies {
    implementation(teavm.libs.jsoApis)
}

teavm {
    js {
        mainClass = "souldew.rando.Main"
        moduleType = org.teavm.gradle.api.JSModuleType.ES2015
        obfuscated = true
        strict = true
        optimization = org.teavm.gradle.api.OptimizationLevel.AGGRESSIVE
        targetFileName = "upr.js"
    }
}
