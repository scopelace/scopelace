#!/bin/sh
# Builds scopelace-burp.jar with a plain JDK (17 or newer); no Gradle needed.
# The Montoya API is compile-only: Burp provides it at runtime.
set -eu
cd "$(dirname "$0")"
MONTOYA_VERSION=2025.5
mkdir -p build/classes dist
if [ ! -f build/montoya-api.jar ]; then
  curl -sSfL -o build/montoya-api.jar "https://repo1.maven.org/maven2/net/portswigger/burp/extensions/montoya-api/${MONTOYA_VERSION}/montoya-api-${MONTOYA_VERSION}.jar"
fi
javac --release 17 -cp build/montoya-api.jar -d build/classes src/main/java/dev/scopelace/burp/*.java
jar --create --file dist/scopelace-burp.jar -C build/classes .
echo "Built dist/scopelace-burp.jar"
