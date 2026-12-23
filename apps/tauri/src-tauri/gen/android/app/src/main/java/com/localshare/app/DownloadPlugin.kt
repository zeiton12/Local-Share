package com.localshare.app

import android.app.Activity
import android.app.DownloadManager
import android.content.Context
import android.net.Uri
import android.os.Environment
import app.tauri.annotation.Command
import app.tauri.annotation.InvokeArg
import app.tauri.annotation.TauriPlugin
import app.tauri.plugin.Invoke
import app.tauri.plugin.Plugin

@InvokeArg
class DownloadArgs {
  var url: String? = null
  var fileName: String? = null
}

@TauriPlugin
class DownloadPlugin(private val activity: Activity) : Plugin(activity) {
  @Command
  fun download(invoke: Invoke) {
    try {
      val args = invoke.parseArgs(DownloadArgs::class.java)
      val url = args.url ?: throw IllegalArgumentException("Missing download URL.")
      val safeName = sanitize(args.fileName)
      val manager = activity.getSystemService(Context.DOWNLOAD_SERVICE) as DownloadManager
      val request = DownloadManager.Request(Uri.parse(url))
        .setTitle(safeName)
        .setDescription("LocalShare")
        .setNotificationVisibility(DownloadManager.Request.VISIBILITY_VISIBLE_NOTIFY_COMPLETED)
        .setAllowedOverMetered(true)
        .setAllowedOverRoaming(true)
        .setDestinationInExternalPublicDir(Environment.DIRECTORY_DOWNLOADS, safeName)
      manager.enqueue(request)
      invoke.resolve()
    } catch (e: Exception) {
      invoke.reject(e.message ?: "Download failed.")
    }
  }

  private fun sanitize(name: String?): String {
    val base = (name ?: "localshare-file")
      .substringAfterLast('/')
      .substringAfterLast('\\')
      .replace(Regex("[\\r\\n\\u0000]"), "_")
      .trim()
    return base.ifEmpty { "localshare-file" }.take(180)
  }
}
