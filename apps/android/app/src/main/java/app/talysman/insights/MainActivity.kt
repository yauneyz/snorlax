package app.talysman.insights

import android.Manifest
import android.content.Intent
import android.content.pm.PackageManager
import android.os.Build
import android.graphics.Color
import android.os.Bundle
import androidx.activity.ComponentActivity
import androidx.activity.result.contract.ActivityResultContracts
import androidx.activity.compose.setContent
import androidx.activity.SystemBarStyle
import androidx.activity.enableEdgeToEdge
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.WindowInsets
import androidx.compose.foundation.layout.WindowInsetsSides
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.only
import androidx.compose.foundation.layout.safeDrawing
import androidx.compose.foundation.layout.windowInsetsPadding
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Tab
import androidx.compose.material3.TabRow
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.core.content.ContextCompat
import app.talysman.insights.notifications.PushNotifications
import app.talysman.insights.ui.ErrorsScreen
import app.talysman.insights.ui.InsightsScreen
import app.talysman.insights.ui.TalysmanColorScheme
import app.talysman.insights.ui.TalysmanPalette

class MainActivity : ComponentActivity() {
    private val notificationPermission = registerForActivityResult(
        ActivityResultContracts.RequestPermission(),
    ) { }

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        if (
            Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU &&
            ContextCompat.checkSelfPermission(this, Manifest.permission.POST_NOTIFICATIONS) !=
                PackageManager.PERMISSION_GRANTED
        ) {
            notificationPermission.launch(Manifest.permission.POST_NOTIFICATIONS)
        }
        PushNotifications.registerCurrentToken(this)
        // The app is always dark, so the system bar icons must always be light — the default
        // follows the phone's light/dark setting and left dark icons on a dark bar in light mode.
        enableEdgeToEdge(
            statusBarStyle = SystemBarStyle.dark(Color.TRANSPARENT),
            navigationBarStyle = SystemBarStyle.dark(Color.TRANSPARENT),
        )
        val initialTab = mutableStateOf(if (intent.getBooleanExtra(EXTRA_OPEN_ERRORS, false)) Tab.ERRORS else Tab.DASHBOARD)
        tabState = initialTab
        setContent {
            MaterialTheme(colorScheme = TalysmanColorScheme) {
                var tab by initialTab
                // Edge-to-edge: the background runs under the status bar, while the tab row (the
                // app's only header) is pushed below it and clear of the punch-hole camera. The
                // bottom inset is left to each screen's list, which scrolls behind the gesture bar.
                Column(
                    Modifier
                        .fillMaxSize()
                        .background(TalysmanPalette.Background)
                        .windowInsetsPadding(WindowInsets.safeDrawing.only(WindowInsetsSides.Top + WindowInsetsSides.Horizontal)),
                ) {
                    TabRow(
                        selectedTabIndex = tab.ordinal,
                        containerColor = TalysmanPalette.Background,
                        contentColor = TalysmanPalette.ForegroundStrong,
                    ) {
                        Tab(
                            selected = tab == Tab.DASHBOARD,
                            onClick = { tab = Tab.DASHBOARD },
                            text = { androidx.compose.material3.Text("Dashboard", fontWeight = FontWeight.SemiBold) },
                        )
                        Tab(
                            selected = tab == Tab.ERRORS,
                            onClick = { tab = Tab.ERRORS },
                            text = { androidx.compose.material3.Text("Errors", fontWeight = FontWeight.SemiBold) },
                        )
                    }
                    when (tab) {
                        Tab.DASHBOARD -> InsightsScreen()
                        Tab.ERRORS -> ErrorsScreen()
                    }
                }
            }
        }
    }

    override fun onNewIntent(intent: Intent) {
        super.onNewIntent(intent)
        setIntent(intent)
        if (intent.getBooleanExtra(EXTRA_OPEN_ERRORS, false)) {
            tabState?.value = Tab.ERRORS
        }
    }

    private enum class Tab { DASHBOARD, ERRORS }

    companion object {
        const val EXTRA_OPEN_ERRORS = "open_errors"
        private var tabState: androidx.compose.runtime.MutableState<Tab>? = null
    }
}
