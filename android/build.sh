#!/bin/sh
# Builds PayPause.apk with the Ubuntu packages: aapt apksigner zipalign dalvik-exchange android-sdk-platform-23 and a JDK.
set -e
cd "$(dirname "$0")"
JAR=/usr/lib/android-sdk/platforms/android-23/android.jar
rm -rf build && mkdir -p build/assets build/classes build/gen
# Play Protect blocks sideloaded APKs that declare notification access, so it is left out unless WARNINGS=1.
cp AndroidManifest.xml build/AndroidManifest.xml
[ "$WARNINGS" = 1 ] || sed -i '/<service android:name=".WatchService"/,/<\/service>/d; /POST_NOTIFICATIONS/d' build/AndroidManifest.xml
cp -r ../index.html ../css ../js ../data ../vendor ../icons ../manifest.webmanifest ../verify.html build/assets/
aapt package -f -m -J build/gen -M build/AndroidManifest.xml -S res -I $JAR
javac -nowarn --release 8 -encoding utf-8 -cp $JAR -d build/classes $(find src build/gen -name '*.java')
dalvik-exchange --dex --output=build/classes.dex build/classes
aapt package -f -M build/AndroidManifest.xml -S res -A build/assets -I $JAR -F build/unaligned.apk
(cd build && aapt add unaligned.apk classes.dex >/dev/null)
zipalign -f 4 build/unaligned.apk build/aligned.apk
[ -f release.jks ] || keytool -genkeypair -keystore release.jks -storepass aiguard-demo -keypass aiguard-demo -alias aiguard -keyalg RSA -keysize 2048 -validity 10000 -dname "CN=PayPause"
apksigner sign --ks release.jks --ks-pass pass:aiguard-demo --out build/PayPause.apk build/aligned.apk
apksigner verify --verbose build/PayPause.apk | head -5
