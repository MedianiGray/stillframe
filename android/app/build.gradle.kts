plugins {
    id("com.android.application")
    id("org.jetbrains.kotlin.android")
}

android {
    namespace = "app.stillframe.android"
    compileSdk = 34

    defaultConfig {
        applicationId = "app.stillframe.android"
        minSdk = 26
        targetSdk = 34
        // versionCode 由 versionName 推出来：major*10000 + minor*100 + patch（0.4.1 → 401）。
        // 改 versionName 时这里要一起改，tools/android-precheck.mjs 会算一遍对不上就红。
        versionCode = 401
        versionName = "0.4.1"
    }

    buildTypes {
        release {
            isMinifyEnabled = false
            proguardFiles(getDefaultProguardFile("proguard-android-optimize.txt"), "proguard-rules.pro")
        }
    }

    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_17
        targetCompatibility = JavaVersion.VERSION_17
    }

    kotlinOptions {
        jvmTarget = "17"
    }

    // 前端产物直接在 assets/www 下，不打进 res，避免被压缩影响 WebView 读取。
    androidResources {
        noCompress += listOf("html", "js", "css", "png", "webp", "svg")
    }
}

dependencies {
    // WebViewAssetLoader：用 https://appassets.androidplatform.net 提供 assets，
    // 避免 file:// 协议下 IndexedDB / CORS / 相对路径的各种坑。
    implementation("androidx.webkit:webkit:1.11.0")
}
