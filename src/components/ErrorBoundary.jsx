import React from 'react'
import { isStaleVersionError, reloadForNewVersion } from '../utils/staleVersion'

export default class ErrorBoundary extends React.Component {
  constructor(props) {
    super(props)
    this.state = { hasError: false, reloading: false }
  }

  static getDerivedStateFromError() {
    return { hasError: true }
  }

  componentDidCatch(error, errorInfo) {
    console.error('App error:', error, errorInfo)
    if (isStaleVersionError(error) && reloadForNewVersion()) this.setState({ reloading: true })
  }

  render() {
    if (this.state.reloading) return null
    if (this.state.hasError) {
      return (
        <div className="min-h-screen flex items-center justify-center bg-background px-4">
          <div className="text-center max-w-md">
            <div className="text-6xl mb-4">😕</div>
            <h1 className="text-2xl font-bold text-gray-800 dark:text-gray-100 mb-2">
              Etwas ist schief gelaufen
            </h1>
            <p className="text-gray-500 dark:text-gray-400 mb-6">
              Ein unerwarteter Fehler ist aufgetreten. Versuche, die Seite neu zu laden.
            </p>
            <button
              onClick={() => window.location.reload()}
              className="bg-orange-500 text-white font-bold px-6 py-3 rounded-xl hover:bg-orange-600 transition-colors"
            >
              Seite neu laden
            </button>
          </div>
        </div>
      )
    }
    return this.props.children
  }
}
