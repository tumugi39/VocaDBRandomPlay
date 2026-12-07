plugins {
    id("com.android.application")
    id("org.jetbrains.kotlin.android")
}

val generatedWebAssetsRoot = layout.buildDirectory.dir("generated/webAssets")
val syncWebAssets by tasks.registering(Copy::class) {
    from(rootProject.file("../web"))
    into(generatedWebAssetsRoot.map { it.dir("web") })
}

android {
    namespace = "com.vocadbrandomplay"
    compileSdk = 36

    defaultConfig {
        applicationId = "com.vocadbrandomplay"
        minSdk = 26
        targetSdk = 36
        versionCode = 1
        versionName = "1.0.0"
    }

    buildTypes {
        release {
            isMinifyEnabled = false
        }
    }

    buildFeatures {
        buildConfig = true
    }

    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_17
        targetCompatibility = JavaVersion.VERSION_17
    }

    kotlinOptions {
        jvmTarget = "17"
    }

    sourceSets["main"].assets.srcDir(generatedWebAssetsRoot)

    testOptions {
        unitTests.isReturnDefaultValues = true
    }
}

tasks.named("preBuild").configure {
    dependsOn(syncWebAssets)
}

tasks.withType<Test>().configureEach {
    val isWindows = System.getProperty("os.name").lowercase().contains("win")
    val hasNonAsciiPath = projectDir.absolutePath.any { it.code > 127 }
    if (isWindows && hasNonAsciiPath) {
        doFirst {
            val stagingRoot = File(System.getProperty("java.io.tmpdir"), "vocadb_android_test_cp_${name}")
            if (stagingRoot.exists()) stagingRoot.deleteRecursively()
            stagingRoot.mkdirs()

            val mapped = LinkedHashMap<File, File>()
            var counter = 0
            fun stageIfNonAscii(src: File): File {
                if (!src.exists() || src.absolutePath.all { it.code <= 127 }) return src
                return mapped.getOrPut(src) {
                    val idx = counter++
                    if (src.isDirectory) {
                        val dst = File(stagingRoot, "dir_$idx")
                        src.copyRecursively(dst, overwrite = true)
                        dst
                    } else {
                        val ext = src.extension.takeIf { it.isNotEmpty() }?.let { ".$it" } ?: ""
                        val dst = File(stagingRoot, "file_$idx$ext")
                        src.copyTo(dst, overwrite = true)
                        dst
                    }
                }
            }

            testClassesDirs = project.files(testClassesDirs.files.map { stageIfNonAscii(it) })
            classpath = project.files(classpath.files.map { stageIfNonAscii(it) })
        }
    }
}

dependencies {
    implementation("androidx.core:core-ktx:1.15.0")
    implementation("androidx.appcompat:appcompat:1.7.0")
    implementation("androidx.activity:activity-ktx:1.9.3")
    implementation("com.squareup.okhttp3:okhttp:4.12.0")

    testImplementation("junit:junit:4.13.2")
    testImplementation("org.json:json:20240303")
    testImplementation("com.squareup.okhttp3:mockwebserver:4.12.0")
}
