# Build: compile with the Gradle wrapper and the locked dependency versions, then unpack the jar
# into the layout the JVM starts fastest from.
FROM eclipse-temurin:25-jdk AS build
WORKDIR /src
COPY gradlew settings.gradle.kts build.gradle.kts gradle.lockfile ./
COPY gradle gradle
RUN ./gradlew --no-daemon --quiet dependencies > /dev/null
COPY src/main src/main
RUN ./gradlew --no-daemon --quiet bootJar \
 && java -Djarmode=tools -jar build/libs/app.jar extract --destination /app

FROM eclipse-temurin:25-jre
WORKDIR /app
COPY --from=build /app ./
COPY train.sh /tmp/train.sh
# A training run: start the app once, send it the requests a visitor sends, and stop it. The JVM
# saves every class those requests loaded and linked, and how its hottest code ran, into an AOT
# cache that each cold start then reads instead of doing that work again.
RUN bash /tmp/train.sh && rm /tmp/train.sh
# The platform passes the port as PORT; 8080 matches `port` in gigadrive.yaml.
EXPOSE 8080
# A Function has one vCPU. On one core, the simple serial garbage collector and the quick first-tier
# compiler alone start the app about a third faster; requests here wait on the database, not the CPU.
# The heap may use 70% of the Function's memory.
CMD ["java", "-XX:+UseSerialGC", "-XX:TieredStopAtLevel=1", "-XX:MaxRAMPercentage=70", "-XX:AOTCache=app.aot", "-jar", "app.jar"]
