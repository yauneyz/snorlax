package app.talysman.insights.ui

import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.WindowInsets
import androidx.compose.foundation.layout.asPaddingValues
import androidx.compose.foundation.layout.navigationBars
import androidx.compose.runtime.Composable
import androidx.compose.ui.unit.dp

/**
 * Padding for a full-screen list under the tab row: the usual 16dp gutter, plus the gesture
 * bar's height at the bottom so the last card scrolls clear of it instead of sitting under the
 * handle (the list itself still draws edge-to-edge behind the bar).
 */
@Composable
fun listPadding(): PaddingValues = PaddingValues(
    start = 16.dp,
    top = 12.dp,
    end = 16.dp,
    bottom = 16.dp + WindowInsets.navigationBars.asPaddingValues().calculateBottomPadding(),
)
