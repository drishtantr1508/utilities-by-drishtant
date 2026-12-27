package com.drishtant.utilities;

import android.animation.Animator;
import android.animation.AnimatorListenerAdapter;
import android.animation.AnimatorSet;
import android.animation.ObjectAnimator;
import android.content.Context;
import android.content.Intent;
import android.content.res.Configuration;
import android.graphics.Color;
import android.media.AudioAttributes;
import android.media.AudioManager;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.os.VibrationEffect;
import android.os.Vibrator;
import android.os.VibratorManager;
import android.view.HapticFeedbackConstants;
import android.view.View;
import android.view.Window;
import android.view.animation.PathInterpolator;
import android.webkit.JavascriptInterface;
import android.speech.tts.TextToSpeech;
import android.speech.tts.UtteranceProgressListener;
import java.util.ArrayList;
import java.util.List;
import java.util.Locale;
import java.util.Set;
import androidx.activity.BackEventCompat;
import androidx.activity.OnBackPressedCallback;
import androidx.annotation.NonNull;
import androidx.biometric.BiometricManager;
import androidx.biometric.BiometricPrompt;
import androidx.core.content.ContextCompat;
import androidx.core.view.WindowCompat;
import androidx.core.view.WindowInsetsControllerCompat;
import android.content.ContentValues;
import android.content.SharedPreferences;
import android.os.Environment;
import android.provider.MediaStore;
import android.widget.Toast;
import java.io.OutputStream;
import android.security.keystore.KeyGenParameterSpec;
import android.security.keystore.KeyProperties;
import android.util.Base64;
import java.nio.charset.StandardCharsets;
import java.security.KeyStore;
import javax.crypto.Cipher;
import javax.crypto.KeyGenerator;
import javax.crypto.SecretKey;
import javax.crypto.spec.GCMParameterSpec;
import org.json.JSONObject;
import com.getcapacitor.BridgeActivity;

public class MainActivity extends BridgeActivity {
    private Vibrator vibrator;
    private TextToSpeech tts;
    private boolean ttsInitialized = false;
    private String pendingSpeechText = null;
    private String pendingLaunchAppId = null;
    private OnBackPressedCallback predictiveBackCallback;

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        setupEdgeToEdge();
        super.onCreate(savedInstanceState);
        setupNativeSplashAnimation();
        setupEdgeToEdge();
        initVibrator();
        initTTS();
        setupPredictiveBack();
        setupBridges();
        handleWidgetLaunch(getIntent());
    }

    private void setupNativeSplashAnimation() {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
            getSplashScreen().setOnExitAnimationListener(splashScreenView -> {
                View iconView = splashScreenView.getIconView();
                if (iconView != null) {
                    ObjectAnimator dipX = ObjectAnimator.ofFloat(iconView, View.SCALE_X, 1f, 0.84f);
                    ObjectAnimator dipY = ObjectAnimator.ofFloat(iconView, View.SCALE_Y, 1f, 0.84f);
                    dipX.setDuration(140);
                    dipY.setDuration(140);

                    ObjectAnimator zoomX = ObjectAnimator.ofFloat(iconView, View.SCALE_X, 0.84f, 22f);
                    ObjectAnimator zoomY = ObjectAnimator.ofFloat(iconView, View.SCALE_Y, 0.84f, 22f);
                    ObjectAnimator iconFade = ObjectAnimator.ofFloat(iconView, View.ALPHA, 1f, 0f);
                    ObjectAnimator bgFade = ObjectAnimator.ofFloat(splashScreenView, View.ALPHA, 1f, 0f);

                    zoomX.setDuration(480);
                    zoomY.setDuration(480);
                    iconFade.setDuration(440);
                    bgFade.setDuration(460);
                    bgFade.setStartDelay(120);

                    AnimatorSet dipSet = new AnimatorSet();
                    dipSet.playTogether(dipX, dipY);

                    AnimatorSet zoomSet = new AnimatorSet();
                    zoomSet.playTogether(zoomX, zoomY, iconFade, bgFade);
                    zoomSet.setInterpolator(new PathInterpolator(0.4f, 0f, 0.2f, 1f));

                    AnimatorSet fullSet = new AnimatorSet();
                    fullSet.playSequentially(dipSet, zoomSet);
                    fullSet.addListener(new AnimatorListenerAdapter() {
                        @Override
                        public void onAnimationEnd(Animator animation) {
                            splashScreenView.remove();
                        }
                    });
                    fullSet.start();
                } else {
                    splashScreenView.remove();
                }
            });
        }
    }

    @Override
    protected void onNewIntent(Intent intent) {
        super.onNewIntent(intent);
        setIntent(intent);
        handleWidgetLaunch(intent);
    }

    private void handleWidgetLaunch(Intent intent) {
        if (intent == null) return;
        String appId = intent.getStringExtra("launch_app_id");
        if (appId != null && !appId.trim().isEmpty()) {
            pendingLaunchAppId = appId.trim();
            dispatchWidgetLaunch();
        }
    }

    private void dispatchWidgetLaunch() {
        if (pendingLaunchAppId == null) return;
        final String appId = pendingLaunchAppId;
        runOnUiThread(() -> {
            if (bridge != null && bridge.getWebView() != null) {
                pendingLaunchAppId = null;
                String js = "window.dispatchEvent(new CustomEvent('WIDGET_LAUNCH', { detail: { appId: '" + appId + "' } }));" +
                            "window.postMessage({ type: 'WIDGET_LAUNCH', appId: '" + appId + "' }, '*');";
                bridge.getWebView().evaluateJavascript(js, null);
            }
        });
    }

    @Override
    public void onResume() {
        super.onResume();
        setupBridges();
        dispatchWidgetLaunch();
        if (tts == null || !ttsInitialized) {
            initTTS();
        }
    }

    private synchronized void initTTS() {
        if (ttsInitialized && tts != null) return;

        try {
            Context appContext = getApplicationContext();
            TextToSpeech.OnInitListener listener = status -> {
                if (status == TextToSpeech.SUCCESS && tts != null) {
                    ttsInitialized = true;
                    try {
                        // 1. Force audio output to standard Media channel (speakers/headphones at media volume)
                        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.LOLLIPOP) {
                            AudioAttributes audioAttrs = new AudioAttributes.Builder()
                                    .setUsage(AudioAttributes.USAGE_MEDIA)
                                    .setContentType(AudioAttributes.CONTENT_TYPE_SPEECH)
                                    .build();
                            tts.setAudioAttributes(audioAttrs);
                        }

                        // 2. Resilient locale setup: try system default first, then US, UK, or any available English
                        int result = tts.setLanguage(Locale.getDefault());
                        if (result < TextToSpeech.LANG_AVAILABLE) {
                            result = tts.setLanguage(Locale.US);
                            if (result < TextToSpeech.LANG_AVAILABLE) {
                                result = tts.setLanguage(Locale.UK);
                                if (result < TextToSpeech.LANG_AVAILABLE) {
                                    Set<Locale> available = tts.getAvailableLanguages();
                                    if (available != null) {
                                        for (Locale loc : available) {
                                            if (loc.getLanguage().equalsIgnoreCase("en") && tts.setLanguage(loc) >= TextToSpeech.LANG_AVAILABLE) {
                                                break;
                                            }
                                        }
                                    }
                                }
                            }
                        }

                        tts.setSpeechRate(1.0f);
                        tts.setPitch(1.0f);

                        tts.setOnUtteranceProgressListener(new UtteranceProgressListener() {
                            @Override
                            public void onStart(String utteranceId) {
                                notifyTTSState("playing");
                            }

                            @Override
                            public void onDone(String utteranceId) {
                                notifyTTSState("stopped");
                            }

                            @Override
                            public void onError(String utteranceId) {
                                notifyTTSState("error");
                            }
                        });

                        // 3. Flush any queued speech that was triggered prior to init completion
                        if (pendingSpeechText != null) {
                            final String queued = pendingSpeechText;
                            pendingSpeechText = null;
                            speakChunks(queued);
                        }
                    } catch (Exception e) {
                        android.util.Log.e("MainActivity", "Error configuring TTS parameters", e);
                    }
                } else {
                    android.util.Log.e("MainActivity", "TextToSpeech init failed with status: " + status);
                    ttsInitialized = false;
                    tts = null;
                }
            };

            tts = new TextToSpeech(appContext, listener);
        } catch (Exception e) {
            android.util.Log.e("MainActivity", "Failed to construct TextToSpeech", e);
            ttsInitialized = false;
            tts = null;
        }
    }

    private void speakChunks(String text) {
        if (text == null || text.trim().isEmpty()) return;
        final String toSpeak = text.trim();

        runOnUiThread(() -> {
            if (tts != null && ttsInitialized) {
                try {
                    // Maximum safe chunk length is 3000 chars (Android TTS max limit is 4000)
                    List<String> chunks = new ArrayList<>();
                    if (toSpeak.length() <= 3000) {
                        chunks.add(toSpeak);
                    } else {
                        // Split by sentence terminators or newlines
                        String[] sentences = toSpeak.split("(?<=[.!?\\n])\\s+");
                        StringBuilder current = new StringBuilder();
                        for (String s : sentences) {
                            if (current.length() + s.length() + 1 > 3000) {
                                if (current.length() > 0) {
                                    chunks.add(current.toString());
                                    current = new StringBuilder();
                                }
                            }
                            if (s.length() > 3000) {
                                for (int i = 0; i < s.length(); i += 3000) {
                                    chunks.add(s.substring(i, Math.min(i + 3000, s.length())));
                                }
                            } else {
                                if (current.length() > 0) current.append(" ");
                                current.append(s);
                            }
                        }
                        if (current.length() > 0) {
                            chunks.add(current.toString());
                        }
                    }

                    boolean first = true;
                    for (int i = 0; i < chunks.size(); i++) {
                        String chunk = chunks.get(i);
                        Bundle params = new Bundle();
                        params.putInt(TextToSpeech.Engine.KEY_PARAM_STREAM, AudioManager.STREAM_MUSIC);
                        params.putFloat(TextToSpeech.Engine.KEY_PARAM_VOLUME, 1.0f);
                        int queueMode = first ? TextToSpeech.QUEUE_FLUSH : TextToSpeech.QUEUE_ADD;
                        first = false;
                        tts.speak(chunk, queueMode, params, "read_aloud_" + System.currentTimeMillis() + "_" + i);
                    }
                } catch (Exception e) {
                    android.util.Log.e("MainActivity", "TTS speak failed", e);
                }
            } else {
                // If engine not ready yet, record pending text and re-trigger initialization
                pendingSpeechText = toSpeak;
                if (tts == null || !ttsInitialized) {
                    initTTS();
                }
            }
        });
    }

    private void notifyTTSState(String state) {
        runOnUiThread(() -> {
            if (bridge != null && bridge.getWebView() != null) {
                String js = "window.dispatchEvent(new CustomEvent('NATIVE_TTS_STATE', { detail: { state: '" + state + "' } }));" +
                            "window.postMessage({ type: 'NATIVE_TTS_STATE', state: '" + state + "' }, '*');" +
                            "var iframes = document.querySelectorAll('iframe');" +
                            "for (var i = 0; i < iframes.length; i++) {" +
                            "  try { iframes[i].contentWindow.postMessage({ type: 'NATIVE_TTS_STATE', state: '" + state + "' }, '*'); } catch(e){}" +
                            "}";
                bridge.getWebView().evaluateJavascript(js, null);
            }
        });
    }

    private void initVibrator() {
        try {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
                VibratorManager vibratorManager = (VibratorManager) getSystemService(Context.VIBRATOR_MANAGER_SERVICE);
                if (vibratorManager != null) {
                    vibrator = vibratorManager.getDefaultVibrator();
                }
            }
            if (vibrator == null) {
                vibrator = (Vibrator) getSystemService(Context.VIBRATOR_SERVICE);
            }
        } catch (Exception ignored) {}
    }

    @Override
    public void onConfigurationChanged(Configuration newConfig) {
        super.onConfigurationChanged(newConfig);
        setupEdgeToEdge();
    }

    private void setupBridges() {
        if (bridge != null && bridge.getWebView() != null) {
            bridge.getWebView().post(() -> {
                try {
                    bridge.getWebView().getSettings().setMediaPlaybackRequiresUserGesture(false);
                    bridge.getWebView().setVerticalScrollBarEnabled(false);
                    bridge.getWebView().setHorizontalScrollBarEnabled(false);
                    bridge.getWebView().setOverScrollMode(View.OVER_SCROLL_NEVER);
                } catch (Exception ignored) {}
            });

            // Theme Bridge
            bridge.getWebView().addJavascriptInterface(new Object() {
                @JavascriptInterface
                public void setSystemBarTheme(boolean isDark) {
                    runOnUiThread(() -> applySystemBarTheme(isDark));
                }
            }, "AndroidThemeBridge");

            // High-Definition Tactile Haptics Bridge (Pixel & Modern Android LRA actuator)
            bridge.getWebView().addJavascriptInterface(new Object() {
                @JavascriptInterface
                public void click() {
                    triggerHapticEffect("click");
                }

                @JavascriptInterface
                public void tick() {
                    triggerHapticEffect("tick");
                }

                @JavascriptInterface
                public void heavy() {
                    triggerHapticEffect("heavy");
                }

                @JavascriptInterface
                public void zoomStep() {
                    triggerHapticEffect("zoom_step");
                }

                @JavascriptInterface
                public void zoomEnd() {
                    triggerHapticEffect("zoom_end");
                }

                @JavascriptInterface
                public void performHaptic(String type) {
                    triggerHapticEffect(type);
                }
            }, "AndroidHapticsBridge");

            // Native Text-To-Speech Bridge for in-app tools & WebViews
            bridge.getWebView().addJavascriptInterface(new Object() {
                @JavascriptInterface
                public void speak(String text) {
                    speakChunks(text);
                }

                @JavascriptInterface
                public void stop() {
                    runOnUiThread(() -> {
                        pendingSpeechText = null;
                        if (tts != null && ttsInitialized) {
                            try {
                                tts.stop();
                                notifyTTSState("stopped");
                            } catch (Exception ignored) {}
                        }
                    });
                }

                @JavascriptInterface
                public boolean isSpeaking() {
                    return tts != null && tts.isSpeaking();
                }
            }, "AndroidTTSBridge");

            // App Lifecycle & Widget Deep Link Bridge
            bridge.getWebView().addJavascriptInterface(new Object() {
                @JavascriptInterface
                public boolean hasNativeSplash() {
                    return Build.VERSION.SDK_INT >= Build.VERSION_CODES.S;
                }

                @JavascriptInterface
                public String getInitialLaunchAppId() {
                    String appId = getIntent() != null ? getIntent().getStringExtra("launch_app_id") : null;
                    return appId != null ? appId : "";
                }

                @JavascriptInterface
                public void openExternalUrl(String url) {
                    if (url == null || url.trim().isEmpty()) return;
                    runOnUiThread(() -> {
                        try {
                            Intent browserIntent = new Intent(Intent.ACTION_VIEW, Uri.parse(url.trim()));
                            browserIntent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
                            startActivity(browserIntent);
                        } catch (Exception e) {
                            android.util.Log.e("MainActivity", "Failed to open external URL: " + url, e);
                        }
                    });
                }
            }, "AndroidAppBridge");

            // Predictive Back Gesture Bridge
            bridge.getWebView().addJavascriptInterface(new Object() {
                @JavascriptInterface
                public void setBackEnabled(boolean enabled) {
                    runOnUiThread(() -> {
                        if (predictiveBackCallback != null) {
                            predictiveBackCallback.setEnabled(enabled);
                        }
                    });
                }
            }, "AndroidBackBridge");

            // Native File Download Bridge (saves directly to Android Downloads via MediaStore)
            bridge.getWebView().addJavascriptInterface(new Object() {
                @JavascriptInterface
                public void saveFile(String filename, String mimeType, String base64) {
                    if (base64 == null || base64.isEmpty()) return;
                    new Thread(() -> {
                        try {
                            byte[] bytes = Base64.decode(base64, Base64.DEFAULT);
                            String safeName = (filename != null && !filename.isEmpty()) ? filename : "photograph.jpg";
                            String safeMime = (mimeType != null && !mimeType.isEmpty()) ? mimeType : "image/jpeg";
                            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
                                ContentValues values = new ContentValues();
                                values.put(MediaStore.Downloads.DISPLAY_NAME, safeName);
                                values.put(MediaStore.Downloads.MIME_TYPE, safeMime);
                                values.put(MediaStore.Downloads.RELATIVE_PATH, Environment.DIRECTORY_DOWNLOADS + "/VisualArchive");
                                Uri uri = getContentResolver().insert(MediaStore.Downloads.EXTERNAL_CONTENT_URI, values);
                                if (uri != null) {
                                    try (OutputStream os = getContentResolver().openOutputStream(uri)) {
                                        if (os != null) os.write(bytes);
                                    }
                                }
                            } else {
                                java.io.File dir = Environment.getExternalStoragePublicDirectory(Environment.DIRECTORY_DOWNLOADS);
                                if (!dir.exists()) dir.mkdirs();
                                java.io.File outFile = new java.io.File(dir, safeName);
                                try (java.io.FileOutputStream fos = new java.io.FileOutputStream(outFile)) {
                                    fos.write(bytes);
                                }
                            }
                            runOnUiThread(() -> Toast.makeText(MainActivity.this, "Saved to Downloads: " + safeName, Toast.LENGTH_SHORT).show());
                        } catch (Exception e) {
                            runOnUiThread(() -> Toast.makeText(MainActivity.this, "Download failed", Toast.LENGTH_SHORT).show());
                        }
                    }).start();
                }
            }, "NativeDownloadBridge");

            // Biometric + Hardware Keystore Vault Bridge (supports both Fingerprint & Face Unlock)
            bridge.getWebView().addJavascriptInterface(new Object() {
                @JavascriptInterface
                public boolean isAvailable() {
                    return isBiometricAvailable();
                }

                @JavascriptInterface
                public boolean hasCredential(String key) {
                    if (key == null || key.isEmpty()) return false;
                    SharedPreferences prefs = getSharedPreferences("utilities_biometric_vault", Context.MODE_PRIVATE);
                    return prefs.contains("cred_" + key);
                }

                @JavascriptInterface
                public boolean deleteCredential(String key) {
                    if (key == null || key.isEmpty()) return false;
                    getSharedPreferences("utilities_biometric_vault", Context.MODE_PRIVATE)
                        .edit().remove("cred_" + key).apply();
                    return true;
                }

                @JavascriptInterface
                public void authenticateAndSave(String requestId, String key, String email, String password, String reason) {
                    runOnUiThread(() -> promptBiometric(
                        reason != null && !reason.isEmpty() ? reason : "Confirm biometrics to save login",
                        () -> {
                            boolean ok = saveEncryptedCredential(key, email, password);
                            JSONObject res = new JSONObject();
                            try {
                                res.put("requestId", requestId);
                                res.put("success", ok);
                                if (!ok) res.put("error", "Failed to encrypt credential");
                            } catch (Exception ignored) {}
                            dispatchBiometricResult(res);
                        },
                        (err) -> {
                            JSONObject res = new JSONObject();
                            try {
                                res.put("requestId", requestId);
                                res.put("success", false);
                                res.put("error", err);
                            } catch (Exception ignored) {}
                            dispatchBiometricResult(res);
                        }
                    ));
                }

                @JavascriptInterface
                public void authenticateAndGet(String requestId, String key, String reason) {
                    runOnUiThread(() -> {
                        String[] existing = loadEncryptedCredential(key);
                        if (existing == null) {
                            JSONObject res = new JSONObject();
                            try {
                                res.put("requestId", requestId);
                                res.put("success", false);
                                res.put("error", "No saved credentials");
                            } catch (Exception ignored) {}
                            dispatchBiometricResult(res);
                            return;
                        }
                        promptBiometric(
                            reason != null && !reason.isEmpty() ? reason : "Unlock with Face or Fingerprint",
                            () -> {
                                JSONObject res = new JSONObject();
                                try {
                                    res.put("requestId", requestId);
                                    res.put("success", true);
                                    res.put("email", existing[0]);
                                    res.put("password", existing[1]);
                                } catch (Exception ignored) {}
                                dispatchBiometricResult(res);
                            },
                            (err) -> {
                                JSONObject res = new JSONObject();
                                try {
                                    res.put("requestId", requestId);
                                    res.put("success", false);
                                    res.put("error", err);
                                } catch (Exception ignored) {}
                                dispatchBiometricResult(res);
                            }
                        );
                    });
                }
            }, "NativeBiometricBridge");
        }
    }

    private boolean isBiometricAvailable() {
        BiometricManager bm = BiometricManager.from(this);
        int authenticators = BiometricManager.Authenticators.BIOMETRIC_STRONG
                | BiometricManager.Authenticators.BIOMETRIC_WEAK;
        return bm.canAuthenticate(authenticators) == BiometricManager.BIOMETRIC_SUCCESS;
    }

    private void promptBiometric(String subtitle, Runnable onSuccess, java.util.function.Consumer<String> onError) {
        BiometricPrompt.PromptInfo promptInfo = new BiometricPrompt.PromptInfo.Builder()
                .setTitle("Utilities by Drishtant")
                .setSubtitle(subtitle)
                .setConfirmationRequired(false)
                .setAllowedAuthenticators(
                    BiometricManager.Authenticators.BIOMETRIC_STRONG
                        | BiometricManager.Authenticators.BIOMETRIC_WEAK
                        | BiometricManager.Authenticators.DEVICE_CREDENTIAL
                )
                .build();

        BiometricPrompt biometricPrompt = new BiometricPrompt(
            this,
            ContextCompat.getMainExecutor(this),
            new BiometricPrompt.AuthenticationCallback() {
                @Override
                public void onAuthenticationSucceeded(@NonNull BiometricPrompt.AuthenticationResult result) {
                    onSuccess.run();
                }

                @Override
                public void onAuthenticationError(int errorCode, @NonNull CharSequence errString) {
                    onError.accept(errString.toString());
                }

                @Override
                public void onAuthenticationFailed() {
                    // System UI handles retry feedback automatically
                }
            }
        );
        biometricPrompt.authenticate(promptInfo);
    }

    private SecretKey getOrCreateVaultKey() throws Exception {
        final String alias = "utilities_biometric_aes_key";
        KeyStore ks = KeyStore.getInstance("AndroidKeyStore");
        ks.load(null);
        if (ks.containsAlias(alias)) {
            return ((KeyStore.SecretKeyEntry) ks.getEntry(alias, null)).getSecretKey();
        }
        KeyGenerator kg = KeyGenerator.getInstance(KeyProperties.KEY_ALGORITHM_AES, "AndroidKeyStore");
        kg.init(new KeyGenParameterSpec.Builder(
                alias,
                KeyProperties.PURPOSE_ENCRYPT | KeyProperties.PURPOSE_DECRYPT
            )
            .setBlockModes(KeyProperties.BLOCK_MODE_GCM)
            .setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE)
            .setKeySize(256)
            .build());
        return kg.generateKey();
    }

    private boolean saveEncryptedCredential(String key, String email, String password) {
        try {
            JSONObject obj = new JSONObject();
            obj.put("email", email);
            obj.put("password", password);
            byte[] plain = obj.toString().getBytes(StandardCharsets.UTF_8);
            Cipher cipher = Cipher.getInstance("AES/GCM/NoPadding");
            cipher.init(Cipher.ENCRYPT_MODE, getOrCreateVaultKey());
            byte[] iv = cipher.getIV();
            byte[] encrypted = cipher.doFinal(plain);
            byte[] combined = new byte[iv.length + encrypted.length];
            System.arraycopy(iv, 0, combined, 0, iv.length);
            System.arraycopy(encrypted, 0, combined, iv.length, encrypted.length);
            String encoded = Base64.encodeToString(combined, Base64.NO_WRAP);
            getSharedPreferences("utilities_biometric_vault", Context.MODE_PRIVATE)
                .edit().putString("cred_" + key, encoded).apply();
            return true;
        } catch (Exception e) {
            return false;
        }
    }

    private String[] loadEncryptedCredential(String key) {
        try {
            String encoded = getSharedPreferences("utilities_biometric_vault", Context.MODE_PRIVATE)
                .getString("cred_" + key, null);
            if (encoded == null) return null;
            byte[] combined = Base64.decode(encoded, Base64.NO_WRAP);
            byte[] iv = new byte[12];
            byte[] encrypted = new byte[combined.length - 12];
            System.arraycopy(combined, 0, iv, 0, 12);
            System.arraycopy(combined, 12, encrypted, 0, encrypted.length);
            Cipher cipher = Cipher.getInstance("AES/GCM/NoPadding");
            cipher.init(Cipher.DECRYPT_MODE, getOrCreateVaultKey(), new GCMParameterSpec(128, iv));
            byte[] plain = cipher.doFinal(encrypted);
            JSONObject obj = new JSONObject(new String(plain, StandardCharsets.UTF_8));
            return new String[] { obj.getString("email"), obj.getString("password") };
        } catch (Exception e) {
            return null;
        }
    }

    private void dispatchBiometricResult(JSONObject payload) {
        runOnUiThread(() -> {
            if (bridge != null && bridge.getWebView() != null) {
                String js = "window.dispatchEvent(new CustomEvent('NATIVE_BIOMETRIC_RESULT', { detail: " + payload.toString() + " }));";
                bridge.getWebView().evaluateJavascript(js, null);
            }
        });
    }

    private void setupPredictiveBack() {
        predictiveBackCallback = new OnBackPressedCallback(false) {
            @Override
            public void handleOnBackStarted(@NonNull BackEventCompat backEvent) {
                dispatchBackGesture("START", backEvent.getProgress(), backEvent.getSwipeEdge(), backEvent.getTouchX(), backEvent.getTouchY());
            }

            @Override
            public void handleOnBackProgressed(@NonNull BackEventCompat backEvent) {
                dispatchBackGesture("PROGRESS", backEvent.getProgress(), backEvent.getSwipeEdge(), backEvent.getTouchX(), backEvent.getTouchY());
            }

            @Override
            public void handleOnBackPressed() {
                dispatchBackGesture("INVOKED", 1.0f, 0, 0, 0);
            }

            @Override
            public void handleOnBackCancelled() {
                dispatchBackGesture("CANCELLED", 0.0f, 0, 0, 0);
            }
        };

        getOnBackPressedDispatcher().addCallback(this, predictiveBackCallback);
    }

    private void dispatchBackGesture(String type, float progress, int swipeEdge, float touchX, float touchY) {
        runOnUiThread(() -> {
            if (bridge != null && bridge.getWebView() != null) {
                String js = "window.dispatchEvent(new CustomEvent('NATIVE_PREDICTIVE_BACK', { detail: { " +
                            "type: '" + type + "', " +
                            "progress: " + progress + ", " +
                            "edge: " + swipeEdge + ", " +
                            "touchX: " + touchX + ", " +
                            "touchY: " + touchY + " } }));";
                bridge.getWebView().evaluateJavascript(js, null);
            }
        });
    }

    private void triggerHapticEffect(String type) {
        runOnUiThread(() -> {
            View targetView = (bridge != null && bridge.getWebView() != null) ? bridge.getWebView() : getWindow().getDecorView();

            if (vibrator != null && vibrator.hasVibrator()) {
                try {
                    if ("click".equals(type) || "button".equals(type)) {
                        // Pixel HD crisp mechanical click
                        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R && vibrator.areAllPrimitivesSupported(VibrationEffect.Composition.PRIMITIVE_CLICK)) {
                            vibrator.vibrate(VibrationEffect.startComposition()
                                    .addPrimitive(VibrationEffect.Composition.PRIMITIVE_CLICK, 0.75f)
                                    .compose());
                            return;
                        } else if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
                            vibrator.vibrate(VibrationEffect.createPredefined(VibrationEffect.EFFECT_CLICK));
                            return;
                        }
                    } else if ("tick".equals(type) || "selection".equals(type)) {
                        // Subtle clock tick / notched selection
                        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R && vibrator.areAllPrimitivesSupported(VibrationEffect.Composition.PRIMITIVE_TICK)) {
                            vibrator.vibrate(VibrationEffect.startComposition()
                                    .addPrimitive(VibrationEffect.Composition.PRIMITIVE_TICK, 0.45f)
                                    .compose());
                            return;
                        } else if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
                            vibrator.vibrate(VibrationEffect.createPredefined(VibrationEffect.EFFECT_TICK));
                            return;
                        }
                    } else if ("scroll_tick_subtle".equals(type)) {
                        // Subtle delicate mechanical detent while scrolling
                        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R && vibrator.areAllPrimitivesSupported(VibrationEffect.Composition.PRIMITIVE_LOW_TICK)) {
                            vibrator.vibrate(VibrationEffect.startComposition()
                                    .addPrimitive(VibrationEffect.Composition.PRIMITIVE_LOW_TICK, 0.24f)
                                    .compose());
                            return;
                        } else if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
                            vibrator.vibrate(VibrationEffect.createPredefined(VibrationEffect.EFFECT_TICK));
                            return;
                        }
                    } else if ("scroll_end_subtle".equals(type)) {
                        // Subtle pronounced click at the end of scroll
                        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R && vibrator.areAllPrimitivesSupported(VibrationEffect.Composition.PRIMITIVE_CLICK)) {
                            vibrator.vibrate(VibrationEffect.startComposition()
                                    .addPrimitive(VibrationEffect.Composition.PRIMITIVE_CLICK, 0.90f)
                                    .compose());
                            return;
                        } else if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
                            vibrator.vibrate(VibrationEffect.createPredefined(VibrationEffect.EFFECT_HEAVY_CLICK));
                            return;
                        }
                    } else if ("scroll_tick".equals(type)) {
                        // Crisp, tactile mechanical detent while scrolling
                        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R && vibrator.areAllPrimitivesSupported(VibrationEffect.Composition.PRIMITIVE_TICK)) {
                            vibrator.vibrate(VibrationEffect.startComposition()
                                    .addPrimitive(VibrationEffect.Composition.PRIMITIVE_TICK, 0.45f)
                                    .compose());
                            return;
                        } else if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R && vibrator.areAllPrimitivesSupported(VibrationEffect.Composition.PRIMITIVE_LOW_TICK)) {
                            vibrator.vibrate(VibrationEffect.startComposition()
                                    .addPrimitive(VibrationEffect.Composition.PRIMITIVE_LOW_TICK, 0.55f)
                                    .compose());
                            return;
                        } else if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
                            vibrator.vibrate(VibrationEffect.createPredefined(VibrationEffect.EFFECT_TICK));
                            return;
                        }
                    } else if ("scroll_end".equals(type)) {
                        // Pronounced mechanical click at the very end of scroll
                        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R && vibrator.areAllPrimitivesSupported(VibrationEffect.Composition.PRIMITIVE_CLICK)) {
                            vibrator.vibrate(VibrationEffect.startComposition()
                                    .addPrimitive(VibrationEffect.Composition.PRIMITIVE_CLICK, 1.0f)
                                    .compose());
                            return;
                        } else if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
                            vibrator.vibrate(VibrationEffect.createPredefined(VibrationEffect.EFFECT_HEAVY_CLICK));
                            return;
                        }
                    } else if ("zoom_step".equals(type)) {
                        // Elongated ratcheting texture while zooming
                        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R && vibrator.areAllPrimitivesSupported(VibrationEffect.Composition.PRIMITIVE_LOW_TICK)) {
                            vibrator.vibrate(VibrationEffect.startComposition()
                                    .addPrimitive(VibrationEffect.Composition.PRIMITIVE_LOW_TICK, 0.35f)
                                    .compose());
                            return;
                        } else if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
                            vibrator.vibrate(VibrationEffect.createPredefined(VibrationEffect.EFFECT_TICK));
                            return;
                        }
                    } else if ("zoom_end".equals(type) || "heavy".equals(type)) {
                        // Distinguished mechanical conclusion
                        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R && vibrator.areAllPrimitivesSupported(VibrationEffect.Composition.PRIMITIVE_THUD)) {
                            vibrator.vibrate(VibrationEffect.startComposition()
                                    .addPrimitive(VibrationEffect.Composition.PRIMITIVE_THUD, 0.85f)
                                    .compose());
                            return;
                        } else if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
                            vibrator.vibrate(VibrationEffect.createPredefined(VibrationEffect.EFFECT_HEAVY_CLICK));
                            return;
                        }
                    }
                } catch (Exception ignored) {}
            }

            // High-fidelity fallback via View Haptic Feedback Constants (uses Pixel ROM tuning)
            if (targetView != null) {
                int flags = HapticFeedbackConstants.FLAG_IGNORE_GLOBAL_SETTING | HapticFeedbackConstants.FLAG_IGNORE_VIEW_SETTING;
                if ("zoom_end".equals(type) || "heavy".equals(type)) {
                    targetView.performHapticFeedback(HapticFeedbackConstants.CONFIRM, flags);
                } else if ("tick".equals(type) || "zoom_step".equals(type)) {
                    targetView.performHapticFeedback(HapticFeedbackConstants.CLOCK_TICK, flags);
                } else {
                    targetView.performHapticFeedback(HapticFeedbackConstants.KEYBOARD_TAP, flags);
                }
            }
        });
    }

    private void applySystemBarTheme(boolean isDark) {
        Window window = getWindow();
        WindowInsetsControllerCompat controller = WindowCompat.getInsetsController(window, window.getDecorView());
        if (controller != null) {
            controller.setAppearanceLightStatusBars(!isDark);
            controller.setAppearanceLightNavigationBars(!isDark);
        }
    }

    private void setupEdgeToEdge() {
        Window window = getWindow();

        // 1. Enable Edge-to-Edge: content flows seamlessly under status bar & gesture navigation bar
        WindowCompat.setDecorFitsSystemWindows(window, false);
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
            android.view.WindowManager.LayoutParams lp = window.getAttributes();
            lp.layoutInDisplayCutoutMode = android.view.WindowManager.LayoutParams.LAYOUT_IN_DISPLAY_CUTOUT_MODE_ALWAYS;
            window.setAttributes(lp);
        }

        // 2. Make system bars transparent
        window.setStatusBarColor(Color.TRANSPARENT);
        window.setNavigationBarColor(Color.TRANSPARENT);

        // 3. Remove translucent scrims over gesture bar (Android 10+ / API 29+)
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
            window.setNavigationBarContrastEnforced(false);
            window.setStatusBarContrastEnforced(false);
        }

        // 4. Adapt icon colors for status and navigation bars according to system dark/light theme
        int nightMode = getResources().getConfiguration().uiMode & Configuration.UI_MODE_NIGHT_MASK;
        boolean isDark = nightMode == Configuration.UI_MODE_NIGHT_YES;
        window.getDecorView().setBackgroundColor(isDark ? Color.BLACK : Color.WHITE);
        applySystemBarTheme(isDark);
    }

    @Override
    public void onDestroy() {
        if (tts != null) {
            try {
                tts.stop();
                tts.shutdown();
            } catch (Exception ignored) {}
        }
        super.onDestroy();
    }
}
