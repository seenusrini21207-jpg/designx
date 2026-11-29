#include <WiFi.h>
#include <WiFiMulti.h>
#include <esp_camera.h>
#include <esp32cam.h>
#include <WebServer.h>
#include "soc/soc.h"
#include "soc/rtc_cntl_reg.h"

WiFiMulti wifiMulti;

WebServer server(80);
WebServer server81(81);

// Hardware Pins (AI-Thinker ESP32-CAM)
const int FLASH_LED = 4;
const int RED_LED   = 12;
const int GREEN_LED = 13;
const int BUZZER    = 14;

void triggerFeedback(bool approved) {
  if (approved) {
    Serial.println("[ESP32] Scan APPROVED: Green LED ON");
    digitalWrite(GREEN_LED, HIGH);
    digitalWrite(RED_LED, LOW);
    digitalWrite(BUZZER, LOW);
    delay(1500);
    digitalWrite(GREEN_LED, LOW);
  } else {
    Serial.println("[ESP32] Scan REJECTED: Red LED & Buzzer ON");
    digitalWrite(RED_LED, HIGH);
    digitalWrite(BUZZER, HIGH);
    digitalWrite(GREEN_LED, LOW);
    delay(1500);
    digitalWrite(RED_LED, LOW);
    digitalWrite(BUZZER, LOW);
  }
}

// Single JPEG capture snapshot handler (ultra-reliable, never flickers or drops)
void handleStill(WebServer &srv) {
  auto frame = esp32cam::capture();
  if (frame == nullptr) {
    srv.send(503, "text/plain", "Capture error");
    return;
  }
  srv.setContentLength(frame->size());
  srv.send(200, "image/jpeg");
  WiFiClient client = srv.client();
  if (client) {
    frame->writeTo(client);
  }
}

// Continuous MJPEG stream handler with pacing delay
void handleStream(WebServer &srv) {
  WiFiClient client = srv.client();
  if (!client) return;

  client.setNoDelay(true);
  client.setTimeout(2);

  client.print("HTTP/1.1 200 OK\r\n"
               "Access-Control-Allow-Origin: *\r\n"
               "Content-Type: multipart/x-mixed-replace; boundary=frame_boundary\r\n\r\n");

  while (client.connected()) {
    auto frame = esp32cam::capture();
    if (frame == nullptr) {
      delay(20);
      continue;
    }

    client.print("--frame_boundary\r\n"
                 "Content-Type: image/jpeg\r\n"
                 "Content-Length: " + String(frame->size()) + "\r\n\r\n");

    if (!frame->writeTo(client)) {
      break;
    }
    client.print("\r\n");
    delay(35); // Pace frames to prevent TCP buffer congestion
  }
  Serial.println("[ESP32] Stream client disconnected");
}

void serveStill80()  { handleStill(server); }
void serveStream80() { handleStream(server); }
void serveStill81()  { handleStill(server81); }
void serveStream81() { handleStream(server81); }

void serveFeedback80() {
  String status = server.arg("status");
  if (status.length() == 0) status = server.arg("result");
  bool approved = (status.equalsIgnoreCase("approved") || status.equalsIgnoreCase("eligible") || status.equalsIgnoreCase("true") || status.equalsIgnoreCase("1"));
  server.sendHeader("Access-Control-Allow-Origin", "*");
  server.send(200, "application/json", approved ? "{\"ok\":true,\"feedback\":\"approved\"}" : "{\"ok\":true,\"feedback\":\"rejected\"}");
  triggerFeedback(approved);
}

void serveFeedback81() {
  String status = server81.arg("status");
  if (status.length() == 0) status = server81.arg("result");
  bool approved = (status.equalsIgnoreCase("approved") || status.equalsIgnoreCase("eligible") || status.equalsIgnoreCase("true") || status.equalsIgnoreCase("1"));
  server81.sendHeader("Access-Control-Allow-Origin", "*");
  server81.send(200, "application/json", approved ? "{\"ok\":true,\"feedback\":\"approved\"}" : "{\"ok\":true,\"feedback\":\"rejected\"}");
  triggerFeedback(approved);
}

void serveFlash80() {
  String st = server.arg("state");
  bool on = (st == "1" || st.equalsIgnoreCase("on") || st.equalsIgnoreCase("true"));
  digitalWrite(FLASH_LED, on ? HIGH : LOW);
  server.sendHeader("Access-Control-Allow-Origin", "*");
  server.send(200, "application/json", on ? "{\"flash\":true}" : "{\"flash\":false}");
}

void serveFlash81() {
  String st = server81.arg("state");
  bool on = (st == "1" || st.equalsIgnoreCase("on") || st.equalsIgnoreCase("true"));
  digitalWrite(FLASH_LED, on ? HIGH : LOW);
  server81.sendHeader("Access-Control-Allow-Origin", "*");
  server81.send(200, "application/json", on ? "{\"flash\":true}" : "{\"flash\":false}");
}

void applyResolution(String res) {
  sensor_t *s = esp_camera_sensor_get();
  if (s == nullptr) return;
  #ifdef FRAMESIZE_FHD
  if (res.equalsIgnoreCase("fhd") || res == "1080" || res == "1920") s->set_framesize(s, FRAMESIZE_FHD);
  else
  #endif
  if (res.equalsIgnoreCase("uxga") || res == "1600" || res == "1200" || res == "1080" || res.equalsIgnoreCase("fhd")) s->set_framesize(s, FRAMESIZE_UXGA);
  else if (res.equalsIgnoreCase("sxga") || res == "1280") s->set_framesize(s, FRAMESIZE_SXGA);
  else if (res.equalsIgnoreCase("hd") || res == "720") s->set_framesize(s, FRAMESIZE_HD);
  else if (res.equalsIgnoreCase("xga") || res == "1024") s->set_framesize(s, FRAMESIZE_XGA);
  else if (res.equalsIgnoreCase("svga") || res == "800") s->set_framesize(s, FRAMESIZE_SVGA);
  else s->set_framesize(s, FRAMESIZE_VGA);
}

void serveResolution80() {
  String res = server.arg("res");
  applyResolution(res);
  server.sendHeader("Access-Control-Allow-Origin", "*");
  server.send(200, "application/json", "{\"ok\":true,\"resolution\":\"" + res + "\"}");
}

void serveResolution81() {
  String res = server81.arg("res");
  applyResolution(res);
  server81.sendHeader("Access-Control-Allow-Origin", "*");
  server81.send(200, "application/json", "{\"ok\":true,\"resolution\":\"" + res + "\"}");
}

void setup() {
  Serial.begin(115200);
  Serial.println();
  Serial.println("==================================================");
  Serial.println("  CampusRide ESP32-CAM Video Streamer Starting... ");
  Serial.println("==================================================");

  // Disable brownout detector to prevent Wi-Fi TX voltage drops
  WRITE_PERI_REG(RTC_CNTL_BROWN_OUT_REG, 0);

  pinMode(FLASH_LED, OUTPUT);
  pinMode(RED_LED, OUTPUT);
  pinMode(GREEN_LED, OUTPUT);
  pinMode(BUZZER, OUTPUT);

  digitalWrite(FLASH_LED, LOW);
  digitalWrite(RED_LED, LOW);
  digitalWrite(GREEN_LED, LOW);
  digitalWrite(BUZZER, LOW);

  using namespace esp32cam;
  Config cfg;
  cfg.setPins(pins::AiThinker);
  auto fullHd = esp32cam::Resolution::find(1600, 1200); // Full High Resolution UXGA (1600x1200, 2-Megapixel sensor max)
  cfg.setResolution(fullHd.isValid() ? fullHd : esp32cam::Resolution::find(1280, 1024));
  cfg.setBufferCount(2);
  cfg.setJpeg(85); // Ultra-clear quality for barcode detail and sharpness

  bool ok = Camera.begin(cfg);
  if (!ok) {
    Serial.println("[ESP32] Camera init failed! Check camera ribbon cable.");
    while (true) {
      digitalWrite(RED_LED, HIGH); delay(200);
      digitalWrite(RED_LED, LOW);  delay(200);
    }
  }
  Serial.println("[ESP32] Camera Initialized Successfully!");

  // Hardware sensor enhancements for barcode scanning
  sensor_t *s = esp_camera_sensor_get();
  if (s != nullptr) {
    s->set_contrast(s, 2);   // Boost contrast for sharp barcode lines
    s->set_sharpness(s, 2);  // Boost edge sharpness
    s->set_brightness(s, 1); // Clean white card background
  }

  WiFi.mode(WIFI_STA);
  wifiMulti.addAP("Seenu's wifi", "seenu@7787");
  wifiMulti.addAP("Ultra", "77872007");

  Serial.println("[ESP32] Connecting to Wi-Fi (Seenu's wifi / Ultra)...");

  while (wifiMulti.run() != WL_CONNECTED) {
    delay(500);
    Serial.print(".");
  }

  Serial.println();
  Serial.println("==================================================");
  Serial.print("   Wi-Fi Connected! IP Address: ");
  Serial.println(WiFi.localIP());
  Serial.println("==================================================");
  Serial.print("   Snapshot Frame URL: http://");
  Serial.print(WiFi.localIP());
  Serial.println("/capture");
  Serial.print("   MJPEG Stream URL:   http://");
  Serial.print(WiFi.localIP());
  Serial.println("/stream");
  Serial.println("==================================================");

  // Routes for Port 80
  server.on("/capture", HTTP_GET, serveStill80);
  server.on("/cam.jpg", HTTP_GET, serveStill80);
  server.on("/stream", HTTP_GET, serveStream80);
  server.on("/mjpeg", HTTP_GET, serveStream80);
  server.on("/feedback", serveFeedback80);
  server.on("/flash", serveFlash80);
  server.on("/resolution", serveResolution80);
  server.on("/", HTTP_GET, serveStill80);
  server.begin();

  // Routes for Port 81
  server81.on("/capture", HTTP_GET, serveStill81);
  server81.on("/cam.jpg", HTTP_GET, serveStill81);
  server81.on("/stream", HTTP_GET, serveStream81);
  server81.on("/mjpeg", HTTP_GET, serveStream81);
  server81.on("/feedback", serveFeedback81);
  server81.on("/flash", serveFlash81);
  server81.on("/resolution", serveResolution81);
  server81.on("/", HTTP_GET, serveStream81);
  server81.begin();

  // Startup success indicator: Blink Green LED twice
  digitalWrite(GREEN_LED, HIGH); delay(200);
  digitalWrite(GREEN_LED, LOW);  delay(100);
  digitalWrite(GREEN_LED, HIGH); delay(200);
  digitalWrite(GREEN_LED, LOW);
}

void loop() {
  server.handleClient();
  server81.handleClient();
}
