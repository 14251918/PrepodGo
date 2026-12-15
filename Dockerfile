# syntax=docker/dockerfile:1
FROM node:22-bookworm AS android-sdk
ENV DEBIAN_FRONTEND=noninteractive \
    JAVA_HOME=/usr/lib/jvm/java-17-openjdk-amd64 \
    ANDROID_HOME=/opt/android-sdk \
    ANDROID_SDK_ROOT=/opt/android-sdk \
    GRADLE_USER_HOME=/root/.gradle \
    CI=1 \
    EXPO_NO_TELEMETRY=1
ENV PATH="${JAVA_HOME}/bin:${ANDROID_HOME}/cmdline-tools/latest/bin:${ANDROID_HOME}/platform-tools:${PATH}"
RUN apt-get update && apt-get install -y --no-install-recommends \
    openjdk-17-jdk-headless ca-certificates curl unzip git python3 make g++ ninja-build \
    && rm -rf /var/lib/apt/lists/*
# Android SDK CLI tools from Google.
ARG SDK_TOOLS_REV=15859902
RUN mkdir -p "$ANDROID_HOME/cmdline-tools" \
    && curl --fail --show-error --location --retry 3 "https://dl.google.com/android/repository/commandlinetools-linux-${SDK_TOOLS_REV}_latest.zip" -o /tmp/sdk.zip \
    && unzip -q /tmp/sdk.zip -d /tmp/android-tools \
    && mv /tmp/android-tools/cmdline-tools "$ANDROID_HOME/cmdline-tools/latest" \
    && rm -rf /tmp/sdk.zip /tmp/android-tools \
    && yes | sdkmanager --licenses
RUN sdkmanager --install "platform-tools" "platforms;android-36" "build-tools;36.0.0" "ndk;27.1.12297006" "cmake;3.22.1"
WORKDIR /app

FROM android-sdk AS build
COPY package.json package-lock.json ./
RUN --mount=type=cache,target=/root/.npm npm ci --no-audit --no-fund
COPY . .
ARG RUN_CHECKS=1
RUN if [ "$RUN_CHECKS" = 1 ]; then npm run typecheck && npm test -- --runInBand; fi
RUN npx --no-install expo prebuild --platform android --clean --no-install \
    && chmod +x android/gradlew
WORKDIR /app/android
RUN --mount=type=cache,target=/root/.gradle ./gradlew :app:assembleRelease --no-daemon --max-workers=2 -PreactNativeArchitectures=arm64-v8a -Dorg.gradle.jvmargs='-Xmx4g -XX:MaxMetaspaceSize=1g -Dfile.encoding=UTF-8' --stacktrace \
    && mkdir -p /out \
    && cp app/build/outputs/apk/release/app-release.apk /out/PrepodGo-0.3.2-arm64.apk \
    && "$ANDROID_HOME/build-tools/36.0.0/apksigner" verify --verbose /out/PrepodGo-0.3.2-arm64.apk

FROM scratch AS apk
COPY --from=build /out/ /
