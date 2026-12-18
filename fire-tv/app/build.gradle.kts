import com.android.build.api.artifact.SingleArtifact
import com.android.build.api.variant.BuildConfigField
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
    websiteSources.from(xboxWebsite.resolve("app/xbox-math.ts"), xboxWebsite.resolve("public/visuals/xbox-scene.js"))
    kotlinOut.set(layout.buildDirectory.dir("generated/websiteXbox/kotlin"))
    assetOut.set(layout.buildDirectory.dir("generated/websiteXbox/assets"))
}

abstract class StageVividAssets @Inject constructor(private val execOperations: ExecOperations) : DefaultTask() {
    @get:InputFile abstract val helper: RegularFileProperty
    @get:InputFile abstract val manifest: RegularFileProperty
    @get:InputFiles abstract val artwork: ConfigurableFileCollection
    @get:Internal abstract val source: DirectoryProperty
    @get:OutputDirectory abstract val assetOut: DirectoryProperty

    @TaskAction fun stage() {
        execOperations.exec {
            commandLine("python3", helper.get().asFile, source.get().asFile, "--output", assetOut.get().asFile)
        }
    }
}

abstract class VerifyVividApk @Inject constructor(private val execOperations: ExecOperations) : DefaultTask() {
    @get:InputFile abstract val helper: RegularFileProperty
    @get:InputDirectory abstract val apkDirectory: DirectoryProperty

    @TaskAction fun verify() {
        val apks = apkDirectory.get().asFile.listFiles().orEmpty().filter { it.extension == "apk" }
        check(apks.isNotEmpty()) { "No Fire TV APK found for Vivid verification" }
        for (apk in apks) execOperations.exec {
            commandLine("python3", helper.get().asFile, "--check", apk)
        }
    }
}

val vividHelper = rootProject.file("scripts/stage-vivid-assets.py")
val vividManifest = rootProject.file("scripts/vivid-assets.txt")
val vividOverride = providers.gradleProperty("orbitVividAssetsDir")
    .orElse(providers.environmentVariable("ORBIT_VIVID_ASSETS_DIR")).orNull
val vividRequired = providers.gradleProperty("orbitRequireVividAssets").orElse("false").get().toBooleanStrict()
val vividRoot = vividOverride?.let {
    require(it.isNotBlank()) { "Empty Vivid assets directory" }
    rootProject.file(it).also { dir -> require(dir.isDirectory) { "Missing Vivid assets directory: $dir" } }
} ?: file("local-vivid-assets")
val vividFolder = vividRoot.resolve("vivid-tv").takeIf { it.isDirectory } ?: vividRoot
val vividEnabled = vividRequired || vividOverride != null || vividRoot.exists()

val verifyFireTvVividAssets = tasks.register<Exec>("verifyFireTvVividAssets") {
    group = "verification"
    description = "Validate all eleven private Vivid files before assembling a Fire TV candidate."
    commandLine("python3", vividHelper, "--check", vividFolder)
}

// The JVM contract tests invoke the same helper used for packaging.
tasks.withType<Test>().configureEach {
    inputs.files(vividHelper, vividManifest, file("src/main/java/com/example/orbittv/TvVividBackdrop.kt"))
}

if (vividEnabled) {
    androidComponents.onVariants(androidComponents.selector().withFlavor("screen" to "fireTv")) { variant ->
        val suffix = variant.name.replaceFirstChar { it.uppercase() }
        val stage = tasks.register<StageVividAssets>("stage${suffix}VividAssets") {
            dependsOn(verifyFireTvVividAssets)
            helper.set(vividHelper)
            manifest.set(vividManifest)
            source.set(vividFolder)
            artwork.from(vividManifest.readLines().map { vividFolder.resolve(it) })
        }
        variant.sources.assets?.addGeneratedSourceDirectory(stage, StageVividAssets::assetOut)
        val apk = variant.artifacts.get(SingleArtifact.APK)
        val verifyApk = tasks.register<VerifyVividApk>("verify${suffix}VividApk") {
            group = "verification"
            helper.set(vividHelper)
            apkDirectory.set(apk)
        }
        tasks.matching { it.name == "pre${suffix}Build" }.configureEach { dependsOn(verifyFireTvVividAssets) }
        tasks.matching { it.name == "assemble${suffix}" }.configureEach { dependsOn(verifyApk) }
    }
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
        buildConfigField("boolean", "FIRE_TV", "false")
    }


    buildFeatures.buildConfig = true
    testBuildType = providers.gradleProperty("orbitTestBuildType").orElse("debug").get()

    flavorDimensions += "screen"
    productFlavors {
        create("mobile") {
            dimension = "screen"
            providers.gradleProperty("orbitAbi").orNull?.let { abi ->
                require(abi in setOf("arm64-v8a", "armeabi-v7a", "x86", "x86_64"))
                ndk.abiFilters.add(abi)
            }
        }
        create("fireTv") {
            dimension = "screen"
            minSdk = 30
            applicationIdSuffix = ".firetv"
            versionNameSuffix = "-firetv-preview.50"
            ndk.abiFilters.add("armeabi-v7a")
            buildConfigField("boolean", "FIRE_TV", "true")
        }
    }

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
    sourceSets.maybeCreate("fireTvRelease").manifest.srcFile("src/publicBeta/AndroidManifest.xml")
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

androidComponents.beforeVariants(androidComponents.selector().withFlavor("screen" to "fireTv")) { variant ->
    if (variant.buildType !in setOf("debug", "release")) variant.enable = false
}

androidComponents.onVariants(androidComponents.selector().withFlavor("screen" to "fireTv").withBuildType("release")) { variant ->
    variant.buildConfigFields?.put("PUBLIC_BETA", BuildConfigField("boolean", "true", "Show third-party license notices."))
    for (output in variant.outputs) {
        output.versionCode.set(28)
        output.versionName.set("1.9.17-firetv-preview.51")
    }
}

androidComponents.onVariants { variant ->
    if (variant.buildType == "publicBeta") variant.outputs.forEach { output ->
        output.versionCode.set(44)
        output.versionName.set("1.9.18-beta.17")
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
