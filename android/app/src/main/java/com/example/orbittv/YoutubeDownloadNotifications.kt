package com.example.orbittv

import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.net.Uri
import android.os.Build

internal object YoutubeDownloadNotifications {
    private const val channelId = "orbit_youtube_download"
    private const val notificationId = 52812

    fun progress(context: Context, job: OrbitDownload) {
        if (Build.VERSION.SDK_INT >= 33 && context.checkSelfPermission(android.Manifest.permission.POST_NOTIFICATIONS) !=
            PackageManager.PERMISSION_GRANTED) return
        val manager = context.getSystemService(NotificationManager::class.java)
        manager.createNotificationChannel(NotificationChannel(channelId, "YouTube downloads", NotificationManager.IMPORTANCE_LOW))
        val cancel = PendingIntent.getBroadcast(context, 0, Intent(context, YoutubeDownloadCancelReceiver::class.java)
            .setData(Uri.parse("orbit-download://youtube/${job.key}")), PendingIntent.FLAG_IMMUTABLE)
        val percent = if (job.total > 0) ((job.done.toDouble() / job.total) * 100).toInt().coerceIn(0, 100) else 0
        val notification = Notification.Builder(context, channelId)
            .setSmallIcon(android.R.drawable.stat_sys_download)
            .setContentTitle(job.title)
            .setContentText(if (job.youtubeStage == YoutubeDownloadStage.DOWNLOADING && job.total > 0)
                "Downloading · $percent%" else job.youtubeStage?.label ?: "Preparing download")
            .setProgress(100, percent, job.youtubeStage != YoutubeDownloadStage.DOWNLOADING || job.total == 0L)
            .setOngoing(true).setOnlyAlertOnce(true)
            .addAction(Notification.Action.Builder(null, "Cancel", cancel).build())
            .build()
        runCatching { manager.notify(job.key, notificationId, notification) }
    }

    fun clear(context: Context, key: String) =
        context.getSystemService(NotificationManager::class.java).cancel(key, notificationId)
}

class YoutubeDownloadCancelReceiver : BroadcastReceiver() {
    override fun onReceive(context: Context, intent: Intent) {
        val key = intent.data?.lastPathSegment?.takeIf { it.matches(Regex("[a-f0-9]{64}")) } ?: return
        val downloads = OrbitDownloads(context)
        val item = downloads.get(key)?.takeIf { YoutubeDownloadRef.parse(it.source) != null } ?: return
        downloads.request(item, "cancelled")
    }
}
