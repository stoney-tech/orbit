import org.gradle.process.ExecOperations
import javax.inject.Inject

plugins {
    alias(libs.plugins.android.application)
}

abstract class GenerateWebsiteXbox @Inject constructor(private val execOperations: ExecOperations) : DefaultTask() {
    @get:InputFile abstract val generator: RegularFileProperty
    @get:InputFiles abstract val websiteSources: ConfigurableFileCollection
    @get:Internal abstract val websitePath: DirectoryProperty
    @get:OutputDirectory abstract val kotlinOut: DirectoryProperty
    @get:OutputDirectory abstract val assetOut: DirectoryProperty

    @TaskAction fun generate() {
        execOperations.exec {
            commandLine("node", generator.get().asFile, websitePath.get().asFile, kotlinOut.get().asFile, assetOut.get().asFile)
        }
    }
}

val xboxWebsite = rootProject.file(providers.gradleProperty("orbitWebsite").orNull ?: "../orbit-about-website/.sites-checkout")
val generateWebsiteXbox = tasks.register<GenerateWebsiteXbox>("generateWebsiteXbox") {
    generator.set(rootProject.file("scripts/generate-website-xbox.cjs"))
    websitePath.set(xboxWebsite)
    websiteSources.from(xboxWebsite.resolve("app/xbox-math.ts"), xboxWebsite.resolve("public/visuals/xbox-scene.js"),
        xboxWebsite.resolve("public/visuals/dimension-scenes.glsl"))
    kotlinOut.set(layout.buildDirectory.dir("generated/websiteXbox/kotlin"))
    assetOut.set(layout.buildDirectory.dir("generated/websiteXbox/assets"))
}

android {
    namespace = "com.example.orbittv"
    compileSdk {
        version = release(37)
    }

    defaultConfig {
        applicationId = "com.example.orbittv"
        minSdk = 34
        targetSdk = 37
        versionCode = 27
        versionName = "1.9.17"
        testInstrumentationRunner = "com.example.orbittv.DirectProviderDeviceTest"
        buildConfigField("boolean", "PUBLIC_BETA", "false")
        providers.gradleProperty("orbitAbi").orNull?.let { abi ->
            require(abi in setOf("arm64-v8a", "armeabi-v7a", "x86", "x86_64"))
            ndk.abiFilters.add(abi)
        }

    }


    buildFeatures.buildConfig = true
    testBuildType = providers.gradleProperty("orbitTestBuildType").orElse("debug").get()

    buildTypes {
        release {
            optimization {
                enable = true
                packageScope = setOf("androidx.**", "kotlin.**", "kotlinx.**")
            }
        }
        create("publicBeta") {
            initWith(getByName("release"))
            applicationIdSuffix = ".beta"
            matchingFallbacks += "release"
            isDebuggable = false
            ndk.abiFilters.addAll(listOf("arm64-v8a", "x86_64"))
            buildConfigField("boolean", "PUBLIC_BETA", "true")
        }
    }
    lint {
        // This module uses Glide image targets, and its own media-session notification is exempt.
        disable += "NotificationPermission"
    }
    packaging {
        jniLibs.keepDebugSymbols.add("**/*.so")
        jniLibs.useLegacyPackaging = true
    }
    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_11
        targetCompatibility = JavaVersion.VERSION_11
    }
}

val privateH120 = providers.gradleProperty("orbitH120").orNull == "true"
val privateH117 = providers.gradleProperty("orbitH117").orNull == "true"
androidComponents.onVariants { variant ->
    if (variant.buildType == "publicBeta") variant.outputs.forEach { output ->
        output.versionCode.set(if (privateH120) 48 else if (privateH117) 47 else 45)
        output.versionName.set(when {
            privateH120 -> "1.9.18-beta.21-h120"
            privateH117 -> "1.9.18-beta.20-h117"
            else -> "1.9.18-beta.18"
        })
    }
    variant.sources.kotlin?.addGeneratedSourceDirectory(generateWebsiteXbox, GenerateWebsiteXbox::kotlinOut)
    variant.sources.assets?.addGeneratedSourceDirectory(generateWebsiteXbox, GenerateWebsiteXbox::assetOut)
    variant.sources.assets?.addStaticSourceDirectory(xboxWebsite.resolve("lib/universal-media/catalogue").absolutePath)
    variant.sources.assets?.addStaticSourceDirectory(xboxWebsite.resolve("lib/torbox-python").absolutePath)
    variant.sources.assets?.addStaticSourceDirectory(xboxWebsite.resolve("lib/torznab-discovery").absolutePath)
    variant.sources.assets?.addStaticSourceDirectory(xboxWebsite.resolve("lib/publisher-discovery").absolutePath)
    variant.sources.assets?.addStaticSourceDirectory(xboxWebsite.resolve("lib/playback-extras").absolutePath)
}

dependencies {
    implementation("io.github.junkfood02.youtubedl-android:library:0.18.1")
    implementation("io.github.junkfood02.youtubedl-android:ffmpeg:0.18.1")
    implementation("androidx.media3:media3-exoplayer:1.8.0")
    testImplementation("junit:junit:4.13.2")
    testImplementation("org.json:json:20250517")
    implementation(libs.androidx.core.ktx)
    implementation(libs.androidx.fragment)
    constraints { implementation("androidx.collection:collection:1.4.2") }
    implementation(libs.glide)
}
