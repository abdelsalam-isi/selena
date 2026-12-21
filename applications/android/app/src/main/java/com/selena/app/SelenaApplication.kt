package com.selena.app

import android.app.Application
import com.selena.app.data.HermesRepository

class SelenaApplication : Application() {
    lateinit var repository: HermesRepository
        private set

    override fun onCreate() {
        super.onCreate()
        repository = HermesRepository(this)
    }
}
