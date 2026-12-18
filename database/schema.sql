/* Run this from a SQL Server login with database creation permission.
   'Master' is ambiguous: SQL Server master is a system database; this creates
   and uses the separate BI_Team_AI application database. */
IF DB_ID(N'BI_Team_AI') IS NULL
    CREATE DATABASE [BI_Team_AI];
GO
USE [BI_Team_AI];
GO
IF OBJECT_ID(N'dbo.Users', N'U') IS NULL
BEGIN
 CREATE TABLE dbo.Users (
  UserID INT IDENTITY(1,1) NOT NULL CONSTRAINT PK_Users PRIMARY KEY,
  Username NVARCHAR(80) NOT NULL,
  PasswordHash NVARCHAR(255) NOT NULL,
  Role NVARCHAR(10) NOT NULL CONSTRAINT CK_Users_Role CHECK (Role IN (N'Admin', N'User')),
  IsActive BIT NOT NULL CONSTRAINT DF_Users_IsActive DEFAULT (1),
  CreatedAt DATETIME2(3) NOT NULL CONSTRAINT DF_Users_CreatedAt DEFAULT SYSUTCDATETIME(),
  UpdatedAt DATETIME2(3) NOT NULL CONSTRAINT DF_Users_UpdatedAt DEFAULT SYSUTCDATETIME(),
  CONSTRAINT UQ_Users_Username UNIQUE (Username)
 );
END;
IF OBJECT_ID(N'dbo.Conversations', N'U') IS NULL
BEGIN
 CREATE TABLE dbo.Conversations (
  ConversationID BIGINT IDENTITY(1,1) NOT NULL CONSTRAINT PK_Conversations PRIMARY KEY,
  UserID INT NOT NULL,
  Title NVARCHAR(200) NOT NULL CONSTRAINT DF_Conversations_Title DEFAULT (N'New chat'),
  CreatedAt DATETIME2(3) NOT NULL CONSTRAINT DF_Conversations_CreatedAt DEFAULT SYSUTCDATETIME(),
  UpdatedAt DATETIME2(3) NOT NULL CONSTRAINT DF_Conversations_UpdatedAt DEFAULT SYSUTCDATETIME(),
  CONSTRAINT FK_Conversations_Users FOREIGN KEY (UserID) REFERENCES dbo.Users(UserID) ON DELETE CASCADE
 );
 CREATE INDEX IX_Conversations_User_Updated ON dbo.Conversations(UserID, UpdatedAt DESC);
END;
IF OBJECT_ID(N'dbo.Messages', N'U') IS NULL
BEGIN
 CREATE TABLE dbo.Messages (
  MessageID BIGINT IDENTITY(1,1) NOT NULL CONSTRAINT PK_Messages PRIMARY KEY,
  ConversationID BIGINT NOT NULL,
  UserID INT NOT NULL,
  Role NVARCHAR(10) NOT NULL CONSTRAINT CK_Messages_Role CHECK (Role IN (N'User', N'Assistant')),
  Content NVARCHAR(MAX) NOT NULL,
  CreatedAt DATETIME2(3) NOT NULL CONSTRAINT DF_Messages_CreatedAt DEFAULT SYSUTCDATETIME(),
  CONSTRAINT FK_Messages_Conversations FOREIGN KEY (ConversationID) REFERENCES dbo.Conversations(ConversationID) ON DELETE CASCADE,
  CONSTRAINT FK_Messages_Users FOREIGN KEY (UserID) REFERENCES dbo.Users(UserID)
 );
 CREATE INDEX IX_Messages_Conversation_Created ON dbo.Messages(ConversationID, CreatedAt, MessageID);
 CREATE INDEX IX_Messages_User ON dbo.Messages(UserID);
END;
GO
